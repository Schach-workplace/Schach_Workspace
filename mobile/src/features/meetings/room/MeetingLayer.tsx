// M9-T10.1: the page of a running meeting: bar, pictures or the shared screen, one line of notices, round buttons,
// and the sheets of the people. It stands inside <RunningCallSurface>; MeetingRoom.tsx puts it there.
// The video keeps its size: notices and sheets are drawn over it.
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { moderationNoticeText, type ModerationAction } from "../../../../../shared/communication/meetingModeration";
import { CallNotice } from "../../../ui/CallNotice";
import { useMessage } from "../../../ui/Message";
import { color } from "../../../ui/theme";
import { useTextSize } from "../../../ui/useMotion";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useCallRoom } from "../../calls/engine/callRoomContext";
import { useCallMedia } from "../../calls/engine/useCallMedia";
import type { ScreenShare } from "../../calls/engine/useScreenShare";
import type { GroupTile } from "../../calls/group/groupModel";
import { LeaveCallSheet, useLeaveCall } from "../../calls/group/LeaveCallSheet";
import { useDirectChat } from "../../calls/group/useDirectChat";
import type { useGroupPeople } from "../../calls/group/useGroupPeople";
import { useGroupStage } from "../../calls/group/useGroupStage";
import { CallControls } from "../../calls/parts/CallControls";
import { CallToolPanel, type CallPanel } from "../../calls/parts/CallToolPanel";
import { firstName, useCallClock } from "../../calls/parts/callTime";
import { CaptionLines, RecordingLine } from "../../calls/sheets/CallSigns";
import type { CallTools } from "../../calls/sheets/useCallTools";
import { KnockCard } from "../guests/KnockCard";
import type { InRoom } from "../guests/useKnockResult";
import { useKnocks } from "../guests/useKnocks";
import { minutesChange } from "../minutes/MinutesTool";
import type { RoomMinutes } from "../minutes/useMeetingMinutes";
import { hasNotes, type NoteDraft } from "../tools/noteDraft";
import { SmallGroupLine } from "../tools/SmallGroupLine";
import { reactionOf } from "../tools/TileReaction";
import type { MeetingLive } from "../tools/useMeetingLive";
import { useLobby } from "../useLobby";
import { peopleCount, peopleRows, type PersonRow } from "./meetingPeople";
import { MeetingPeopleSheet } from "./MeetingPeopleSheet";
import { MeetingStage } from "./MeetingStage";
import type { TileSource } from "./MeetingTile";
import { MeetingToolSheets, type MeetingSheet, type MeetingToolSheetsProps } from "./MeetingToolSheets";
import { MeetingTopBar } from "./MeetingTopBar";
import { MuteAllSheet } from "./MuteAllSheet";
import { hostActions, PersonActionsSheet } from "./PersonActionsSheet";
import { PinnedLayer, pinnedPerson } from "./PinnedLayer";
import { PresentingLayer } from "./PresentingLayer";
import { PresentQuestion } from "./PresentQuestion";
import { SmallTiles } from "./SmallTiles";
import { meetingNotices } from "./useMeetingNotices";
import { useOwnRights } from "./useOwnRights";
import type { Presenter } from "./usePresenter";
import { useShareRequest } from "./useShareRequest";
import { WhoPresentsSheet } from "./WhoPresentsSheet";
import { WhoWaitsSheet } from "./WhoWaitsSheet";

export type MeetingLayerProps = {
  /** Give the layer a key of these three: another date is another meeting. */
  company: string;
  meetingId: string;
  occurrenceId: string;
  share: ScreenShare;
  presenter: Presenter;
  people: ReturnType<typeof useGroupPeople>;
  /** One sheet at a time. The caller holds it, because an alert can open People. */
  sheet: MeetingSheet;
  onSheet: (sheet: MeetingSheet) => void;
  /** Chat, hands, reactions and polls. The caller reads them, so that they are read once and also while the call is small. */
  live: MeetingLive;
  /** Recording and captions. */
  tools: CallTools;
  /** The minutes of the meeting, and the notice about them. */
  minutes?: RoomMinutes;
  notes: NoteDraft;
  /** The meeting as the calendar knows it. Until it is read, the title is the name of the chat. */
  about: MeetingToolSheetsProps["about"];
};

/** These are told from the state of the meeting, with their button. */
const SAID_ELSEWHERE = new Set(
  ["muted", "muted_all", "unmute_requested", "video_stopped", "share_stopped", "share_requested"].map(moderationNoticeText),
);

export function MeetingLayer({
  company,
  meetingId,
  occurrenceId,
  share,
  presenter,
  people,
  sheet: wantedSheet,
  onSheet,
  live,
  tools,
  minutes,
  notes,
  about,
}: MeetingLayerProps) {
  const room = useCallRoom();
  const w = useWorkspace();
  const say = useMessage();
  const { top } = useSafeAreaInsets();
  const { large } = useTextSize();
  const { moderation, window: place } = room;
  const { state, run, busy } = moderation;
  const userId = w.session?.user.id ?? "";
  const me = state?.me;

  const own = useOwnRights({ moderation, publish: room.publish, media: useCallMedia(room) });
  const stage = useGroupStage({ window: place, media: room.media, people: people.people, nameOf: people.nameOf });
  const lobby = useLobby({ company, meetingId, occurrenceId, reconnecting: room.reconnecting });
  const request = useShareRequest({ company, meetingId, occurrenceId });
  const openChat = useDirectChat(() => place.setMinimized(true));
  const clock = useCallClock(people.facts?.answeredAt);

  const [panel, setPanel] = useState<CallPanel>("");
  const [who, setWho] = useState<{ key: string; back: MeetingSheet }>({ key: "", back: "" });
  const [full, setFull] = useState(false);
  // Where the last action was pressed, so that its answer stands there
  const [failedIn, setFailedIn] = useState<MeetingSheet | "notice" | "">("");
  const problemIn = (where: MeetingSheet | "notice") => (failedIn === where && moderation.notice) || undefined;

  async function act(where: MeetingSheet | "notice", action: ModerationAction, options: Parameters<typeof run>[2] = {}) {
    setFailedIn("");
    const key = options.target ? `${action}:${options.target.id}` : action;
    const done = await run(key, action, options);
    if (!done) setFailedIn(where);
    return done;
  }

  // Everybody, and the shared screens apart from them
  const faces = stage.tiles.filter(({ person }) => person.source === "camera");
  const shared = stage.tiles.find(({ person }) => person.source === "screen_share" && !person.local);
  const rows = peopleRows({ participants: state?.participants ?? [], tiles: faces, hands: live.hands, me: userId, myName: people.myName });
  const waiting = lobby.host ? lobby.waiting : [];
  const inRoom: InRoom = ({ entry }) => {
    const tile = rows.find(({ participant, userId: id }) =>
      entry.guest ? participant?.kind === "guest" && participant.id === entry.id : !!id && id === entry.userId,
    )?.tile;
    return tile?.state === "in_call" ? { microphone: !tile.person.micOff } : null;
  };
  const asking = useKnocks({
    company,
    meetingId,
    occurrenceId,
    lobby,
    nameOf: people.nameOf,
    callId: room.connection.call.id,
    inRoom,
  });

  const other = !presenter.presenting && shared ? shared : null;
  const presenterName = presenter.otherId ? people.nameOf(presenter.otherId) : (other?.person.name ?? "");
  // Who I pinned comes before the screen of somebody else: "Unpin" brings the screen back
  const pinned = presenter.presenting ? undefined : pinnedPerson(stage.tiles);
  const presenting = !pinned && (presenter.presenting || !!other);
  if (full && !other && !pinned) setFull(false);
  // The large picture is on the first page, and only what is on the page is received
  const { page } = place.view;
  const { dispatch } = place;
  useEffect(() => {
    if ((presenting || pinned) && page) dispatch({ type: "page", page: 0 });
  }, [presenting, pinned, page, dispatch]);

  const pinnable = (row: PersonRow) => !!row.tile && !row.you && faces.length > 2;
  const messageable = (row: PersonRow) => !!row.userId && !row.you;
  const lowerable = (row: PersonRow) => !!row.hand && (row.hand.mine || live.host);
  const canOpen = (row: PersonRow) =>
    pinnable(row) || messageable(row) || lowerable(row) || hostActions(row, me, userId).length > 0;
  const openPerson = (row: PersonRow, back: MeetingSheet) => {
    setWho({ key: row.key, back });
    onSheet("person");
  };
  const selected = wantedSheet === "person" ? rows.find(({ key }) => key === who.key) : undefined;
  const canShare = lobby.lobby?.lobby.canShareGuestLinks ?? (lobby.host && me?.role === "host");
  const canInvite = !!about.meeting?.canManage && !room.reconnecting;
  // The person went away, or somebody else presents no more: there is nothing to ask any more
  const gone =
    (wantedSheet === "person" && !selected) ||
    (wantedSheet === "instead" && !presenter.otherId) ||
    (wantedSheet === "muteAll" && !me?.canModerate) ||
    (wantedSheet === "whoWaits" && !lobby.host) ||
    (wantedSheet === "link" && !canShare) ||
    (wantedSheet === "invite" && !canInvite) ||
    (wantedSheet === "groups" && !room.breakouts.view?.canManage) ||
    (wantedSheet === "stopMinutes" && (!minutes?.minutes || minutesChange(minutes.minutes) !== "stop"));
  // What the recording tells or asks comes before everything else
  const { notice: recordingNotice, question } = tools.recording;
  const [answerLater, setAnswerLater] = useState("");
  const recordingAsks = !!recordingNotice || (!!question && question.id !== answerLater);
  const sheet = gone || recordingAsks ? "" : wantedSheet;
  const inChat = sheet === "chat";

  const askable = presenter.oneAtATime && me?.canModerate
    ? rows.filter(
        ({ you, tile, participant }) => !you && tile?.state === "in_call" && participant?.kind === "member" && !participant.shareStopped,
      )
    : [];
  const source: TileSource = {
    trackOf: stage.trackOf,
    shown: stage.shown,
    facing: room.facing,
    myName: people.myName,
    hands: new Set(rows.flatMap(({ hand, tile }) => (hand && tile ? [tile.key] : []))),
    onPressOf: (tile: GroupTile) => {
      if (tile.person.local) return room.video && own.camera ? () => void own.media.toggleCamera() : undefined;
      const row = rows.find((one) => one.tile?.key === tile.key);
      return row && canOpen(row) ? () => openPerson(row, "") : undefined;
    },
    reactionOf: ({ key, person, userId: id }: GroupTile) =>
      reactionOf(live.reactions, {
        mine: person.local,
        userId: id,
        guestName: rows.find(({ tile }) => tile?.key === key)?.name ?? person.name,
      }),
  };

  const present = (replaces = "") => {
    onSheet("");
    request.answer();
    void presenter.start(replaces);
  };
  // The round button opens the question first, and Stop goes through the presenter
  const shareButton: ScreenShare = {
    ...share,
    controller: { ...share.controller, start: async () => onSheet("present"), stop: presenter.stop },
  };
  const leaving = useLeaveCall({
    canEnd: room.canEnd,
    ending: room.ending,
    error: room.error || moderation.notice,
    leave: room.leave,
    end: room.end,
    meeting: true,
  });
  const leave = () => (hasNotes(notes) ? onSheet("leaveNotes") : leaving.press());
  const presentAsked = sheet === "" && !recordingAsks && request.asked && !presenter.presenting && !presenter.busy;
  // The notice of the minutes waits until nothing else is open, and gives way to everything that opens by itself
  const minutesTell =
    !!minutes?.notice && sheet === "" && !recordingAsks && !presentAsked && panel === "" && !leaving.sheet.open;
  const written = minutes?.minutes?.state === "listening";

  const notices = meetingNotices({
    told: [
      room.connection.prejoin?.warning ?? "",
      room.deviceNotice,
      room.interruption.notice,
      room.media.notice,
      room.breakouts.told,
      SAID_ELSEWHERE.has(moderation.told) ? "" : moderation.told,
      share.state.notice,
      presenter.problem,
      problemIn("notice") ?? "",
      // The rights of the meeting could not be read
      state ? "" : moderation.notice,
    ],
    hands: live.hands
      .filter((hand) => !hand.mine)
      .map((hand) => ({ id: `${hand.participantKey ?? hand.userId ?? hand.name}:${hand.raisedAt}`, name: hand.name })),
    me,
    onMicrophone: () => void own.media.toggleMicrophone(),
    onCamera: () => void own.media.toggleCamera(),
    // While the card is open, it tells it
    waiting: asking.folded,
    onWaiting: () => onSheet("people"),
    hostGone: !!state && !state.hostAvailable && me?.role !== "host",
    onTakeOver: () => void act("notice", "claim_host"),
    problems: [own.media.problem, room.breakouts.error, room.media.failure, room.error],
    reconnecting: room.reconnecting,
  });

  const trouble = room.connected && !room.reconnecting && !room.media.failure ? "" : room.status;
  const count = Math.max(1, rows.length); // I am here, also before the room says so
  const size = room.video && count === 2 ? "video call" : peopleCount(count);
  const title = about.meeting?.title || room.name;
  return (
    <View testID="meeting-layer" style={styles.page}>
      <View
        style={styles.page}
        // The chat lies over it: a screen reader finds only the chat
        importantForAccessibility={inChat ? "no-hide-descendants" : "auto"}
        accessibilityElementsHidden={inChat}
      >
        {full ? null : (
          <MeetingTopBar
            title={title}
            subtitle={trouble || [clock, size].filter(Boolean).join(", ")}
            onBack={() => place.setMinimized(true)}
            people={count}
            waiting={waiting.length}
            onPeople={() => onSheet("people")}
            onChat={() => onSheet("chat")}
            news={live.news}
          />
        )}
        {/* In full screen there is no bar, and the signs stay. "Minutes on" alone lies over the picture and takes no room */}
        <View
          pointerEvents="none"
          style={full && (tools.recording.recording ? { paddingTop: top } : written ? [styles.over, { top }] : undefined)}
        >
          <RecordingLine recording={tools.recording} minutes={minutes?.minutes} />
        </View>
        {full ? null : <SmallGroupLine company={company} state={room.breakouts} />}
        <View style={styles.page}>
          {presenting ? (
            <PresentingLayer
              presenter={other ? { name: presenterName, trackRef: stage.trackOf(other.key) } : null}
              watchers={faces.filter(({ person, state: where }) => !person.local && where === "in_call").length}
              onStop={() => void presenter.stop()}
              stopping={presenter.stopping}
              onPresentInstead={
                presenter.otherId && share.capability.visible && share.capability.supported ? () => onSheet("instead") : undefined
              }
              full={full}
              onFull={setFull}
            />
          ) : null}
          <View style={[styles.stage, presenting && styles.below, presenting && large && styles.belowLarge, full && !pinned && styles.hidden]}>
            {pinned ? (
              <PinnedLayer
                tile={pinned}
                mine={faces.find(({ person }) => person.local)}
                source={source}
                full={full}
                onFull={setFull}
                onUnpin={() => dispatch({ type: "pin", key: pinned.key })}
              />
            ) : presenting ? (
              <SmallTiles tiles={faces} source={source} />
            ) : (
              <MeetingStage tiles={faces} source={source} page={stage.page} onPage={(next) => dispatch({ type: "page", page: next })} />
            )}
            {/* Always the same one, so that nothing is told twice. In full screen and in the chat the notices wait */}
            <CallNotice notices={full || inChat ? [] : notices} low={presenting || !!pinned || faces.length !== 2} />
          </View>
          {/* Sound. More of a meeting has its own sheet */}
          <CallToolPanel open={recordingAsks ? "" : panel} onClose={() => setPanel("")} />
          <KnockCard
            asking={asking}
            presenting={presenting}
            onSeats={() => onSheet("whoWaits")}
            onSeeAll={() => onSheet("people")}
          />
        </View>
        <CaptionLines captions={tools.captions} />
        {full ? null : (
          <CallControls
            group
            media={own.media}
            microphone={own.microphone}
            camera={room.video && own.camera}
            share={shareButton}
            otherPresents={!!other || !!presenter.otherId}
            onCannotPresent={(words) => say({ kind: "info", title: "You cannot present now", detail: words })}
            onSound={() => setPanel(panel === "sound" ? "" : "sound")}
            onMore={() => onSheet("tools")}
            onEnd={leave}
          />
        )}
      </View>

      <MeetingPeopleSheet
        open={sheet === "people"}
        onClose={() => onSheet("")}
        rows={rows}
        lobby={lobby}
        moderation={state}
        nameOf={people.nameOf}
        canOpen={canOpen}
        onPerson={(row) => openPerson(row, "people")}
        onLetBackIn={(target) => void act("people", "readmit", { target })}
        onLowerAll={live.host && live.hands.length ? () => void live.lowerAllHands() : undefined}
        onMuteAll={() => onSheet("muteAll")}
        onAllowMicrophones={() => void act("people", "set_allow_unmute", { allowUnmute: true })}
        onWhoWaits={() => onSheet("whoWaits")}
        onTakeOver={() => void act("people", "claim_host")}
        busy={busy}
        error={problemIn("people") ?? live.problem}
      />
      {selected && !recordingAsks ? (
        <PersonActionsSheet
          key={selected.key}
          row={selected}
          actions={hostActions(selected, me, userId)}
          onClose={() => onSheet(who.back)}
          onAction={({ action }) => act("person", action, { target: selected.participant ?? undefined })}
          onPin={
            pinnable(selected) && selected.tile
              ? () => {
                  dispatch({ type: "pin", key: selected.tile?.key ?? "" });
                  onSheet("");
                }
              : undefined
          }
          onMessage={
            messageable(selected)
              ? () => {
                  onSheet("");
                  void openChat(selected.userId, selected.name);
                }
              : undefined
          }
          onLowerHand={
            lowerable(selected)
              ? () => {
                  const { hand } = selected;
                  if (hand?.mine) void live.lowerHand();
                  else if (hand?.participantKey) void live.lowerHandOf(hand.participantKey);
                  onSheet(who.back);
                }
              : undefined
          }
          busy={busy}
          error={problemIn("person")}
        />
      ) : null}
      {sheet === "muteAll" ? (
        <MuteAllSheet
          onClose={() => onSheet("people")}
          onMute={(allowUnmute) =>
            void act("muteAll", "mute_all", { allowUnmute }).then((done) => {
              if (done) onSheet("people");
            })
          }
          busy={busy === "mute_all"}
          error={problemIn("muteAll")}
        />
      ) : null}
      {sheet === "whoWaits" ? <WhoWaitsSheet lobby={lobby} onClose={() => onSheet("people")} /> : null}
      <WhoPresentsSheet
        open={sheet === "present"}
        onClose={() => onSheet("")}
        onMyScreen={() => present()}
        people={askable}
        onAsk={(row) =>
          void act("present", "request_share", { target: row.participant ?? undefined }).then((done) => {
            if (done) say({ kind: "done", title: `${firstName(row.name)} was asked to present` });
          })
        }
        asking={busy.startsWith("request_share:") ? busy.slice("request_share:".length) : ""}
        error={problemIn("present")}
      />
      {sheet === "instead" ? (
        <PresentQuestion why="instead" presenter={presenterName} onPresent={() => present(presenter.otherId)} onClose={() => onSheet("")} />
      ) : null}
      {presentAsked ? (
        <PresentQuestion
          why="asked"
          presenter={presenter.otherId ? presenterName : ""}
          onPresent={() => present(presenter.otherId)}
          onClose={request.answer}
        />
      ) : null}
      <LeaveCallSheet {...leaving.sheet} open={leaving.sheet.open && !recordingAsks} />
      <MeetingToolSheets
        company={company}
        meetingId={meetingId}
        occurrenceId={occurrenceId}
        title={title}
        sheet={sheet}
        onSheet={onSheet}
        live={live}
        tools={tools}
        minutes={minutes}
        minutesTell={minutesTell}
        notes={notes}
        about={about}
        waiting={waiting.length}
        capacity={lobby.lobby?.lobby.capacity}
        canInvite={canInvite}
        canShare={canShare}
        mayShare={lobby.host && canShare}
        canAskToPresent={askable.length > 0}
        onSwitchCamera={own.media.canSwitchCamera ? () => void own.media.switchCamera() : undefined}
        recordingAsks={recordingAsks}
        onAnswerLater={setAnswerLater}
        onLeave={leave}
        onLeaveWithoutNotes={leaving.press}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bar },
  stage: { flex: 1 },
  // A notice always finds its place over the small tiles
  below: { minHeight: 90 },
  belowLarge: { minHeight: 182 },
  hidden: { display: "none" },
  over: { position: "absolute", left: 0, zIndex: 1 },
});
