// M9-T05: the page of one meeting, for the organizer and for invited people. Rows and buttons without the right to
// them are not there. Joining and the recap are pages of their own.
import { router } from "expo-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { conversationDisplayName } from "../../../../shared/communication/identity";
import { minutesTitle } from "../../../../shared/communication/meetingMinutes";
import {
  meetingEditForm,
  occurrenceStatus,
  organizerTimeLabel,
  type Meeting,
  type MeetingForm,
  type MeetingOccurrence,
  type MeetingResponse,
} from "../../../../shared/communication/meetings";
import { ActionStrip } from "../../ui/ActionStrip";
import { Avatar } from "../../ui/Avatar";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { FactRow } from "../../ui/FactRow";
import { IconBox } from "../../ui/IconBox";
import { icons, type AppIcon } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Notice, type NoticeProps } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { Sheet } from "../../ui/Sheet";
import { avatar, border, color, size, space, stroke, text, tone } from "../../ui/theme";
import { Tile } from "../../ui/Tile";
import { RecordingsList } from "../calls/recordings/RecordingsList";
import { GuestListSheet } from "../guests/GuestListSheet";
import { HostLinkSheet } from "../guests/HostLinkSheet";
import { keptGuestLink } from "../guests/useGuestLinks";
import { useClock } from "../home/useClock";
import type { AppMessage } from "../shell/messages";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { zoneName } from "../tasks/timeZones";
import { AnswerSheet } from "./AnswerSheet";
import { InvitePeopleSheet } from "./InvitePeopleSheet";
import { MeetingMoreSheet, type MeetingAction } from "./MeetingMoreSheet";
import { problemWords } from "./meetingProblem";
import { joinFromWords, spanWords } from "./meetingTimes";
import { answerWords, reminderWords, repeatWords, seatWords } from "./meetingWords";
import { hasMinutesRow, MinutesOfPart, MinutesRow } from "./minutes/MinutesRow";
import { useMeetingMinutes } from "./minutes/useMeetingMinutes";
import { MoveDateSheet } from "./MoveDateSheet";
import { OrganizerSheet } from "./OrganizerSheet";
import { OutsideChat, OutsidePolls } from "./OutsideChat";
import { ReminderSheet } from "./ReminderSheet";
import { useMeeting } from "./useMeeting";
import { useMeetingActions } from "./useMeetingActions";
import { WaitingPeople } from "./WaitingPeople";
import { useMeetingNames } from "./useCompanyPeople";

export type MeetingPanel = "join" | "lobby" | "link";
export type MeetingDetailScreenProps = {
  meetingId: string;
  occurrenceId: string; // "" when the link knows only the meeting, as from Search
  initialPanel?: MeetingPanel;
};

type OpenSheet = MeetingAction | "more" | "remind" | "invite" | "link" | "guests" | "takeOver" | "recordings";

/** The date that runs or comes next. When all of them are over, the last one. */
export const nearestDate = ({ occurrences, state }: Meeting, now: number): MeetingOccurrence | undefined =>
  occurrences.find((o) => occurrenceStatus({ ...o, meetingState: state }, now) === "scheduled") ?? occurrences.at(-1);

const LOOK: Record<MeetingResponse | "host", { icon: AppIcon; ink: string; word: string }> = {
  host: { icon: icons.reviewer, ink: color.ink, word: "Host" },
  accepted: { icon: icons.done, ink: tone.green[0], word: answerWords.accepted },
  tentative: { icon: icons.question, ink: tone.blue[0], word: answerWords.tentative },
  declined: { icon: icons.refused, ink: tone.red[0], word: answerWords.declined },
  needs_action: { icon: icons.question, ink: tone.blue[0], word: answerWords.needs_action },
};

function AnswerWord({ of }: { of: keyof typeof LOOK }) {
  const { icon: Icon, ink, word } = LOOK[of];
  return (
    <View style={styles.answer}>
      <Icon size={size.buttonIcon} color={ink} strokeWidth={stroke.icon} />
      <Text style={[styles.word, { color: ink }]}>{word}</Text>
    </View>
  );
}

const SAID: Record<MeetingResponse, string> = {
  accepted: "You said yes",
  tentative: "You said maybe",
  declined: "You said no",
  needs_action: "Answer saved",
};

export function MeetingDetailScreen({ meetingId, occurrenceId, initialPanel }: MeetingDetailScreenProps) {
  const w = useWorkspace();
  const { company, foreground } = w;
  const [dateId, setDateId] = useState(occurrenceId);
  const view = useMeeting({ company, meetingId, occurrenceId: dateId, fallbackZone: "UTC", foreground });
  const [refreshing, setRefreshing] = useState(false);
  const now = useClock(foreground).getTime();
  const { meeting, occurrence } = view;

  // A link can know a date that is not in the meeting any more, or no date at all
  const nearest = meeting && !occurrence ? nearestDate(meeting, now) : undefined;
  if (nearest && nearest.id !== dateId) setDateId(nearest.id);

  const page = { page: "/meeting/[id]", id: meetingId, offlineTitle: "Meetings need internet" };
  if (!meeting || !occurrence) {
    const gone = view.refused || (!!meeting && !nearest);
    return (
      <PageFrame {...page} title="Meeting">
        {gone ? (
          <ScreenState
            icon={icons.meetings}
            title="This meeting is not available"
            detail="It was deleted, or you are not in its chat any more."
            action={{
              label: "Open Meetings",
              icon: icons.meetings,
              onPress: () => router.dismissTo({ pathname: "/meetings", params: { company } }),
            }}
          />
        ) : view.problem ? (
          <ScreenState
            icon={icons.failed}
            title="We could not load this meeting"
            detail="Check your internet, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: () => void view.load() }}
          />
        ) : (
          <Loading label="Loading the meeting" />
        )}
      </PageFrame>
    );
  }
  const otherDate = !!occurrenceId && occurrenceId !== occurrence.id;
  return (
    <MeetingPage
      key={occurrence.id}
      page={page}
      view={view}
      meeting={meeting}
      // The list of dates does not repeat what belongs to the whole meeting
      date={{
        ...occurrence,
        title: meeting.title,
        meetingVersion: meeting.version,
        meetingState: meeting.state,
        organizerId: meeting.organizerId,
      }}
      now={now}
      otherDate={otherDate}
      initialPanel={otherDate ? undefined : initialPanel}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void view.load().finally(() => setRefreshing(false));
      }}
    />
  );
}

type MeetingPageProps = {
  page: { page: string; id: string; offlineTitle: string };
  view: ReturnType<typeof useMeeting>;
  meeting: Meeting;
  date: MeetingOccurrence;
  now: number;
  otherDate: boolean; // not the date of the link
  initialPanel?: MeetingPanel;
  refreshing: boolean;
  onRefresh: () => void;
};

function MeetingPage({ page, view, meeting, date, now, otherDate, initialPanel, refreshing, onRefresh }: MeetingPageProps) {
  const w = useWorkspace();
  const { company, work } = w;
  const me = w.session?.user.id ?? "";
  const say = useMessage();
  const { zone, cancelled, ended, open, load } = view;
  const actions = useMeetingActions({ company, userId: me, onSettled: () => void load() });
  const { busy, problem } = actions;

  const [sheet, setSheet] = useState<OpenSheet | null>(() => {
    if (initialPanel === "lobby") return !cancelled && !ended ? "people" : null;
    if (!meeting.canManage || cancelled || ended) return null;
    // Back from the app that got the new guest link: its sheet is still open
    const shared = !!keptGuestLink({ company, meetingId: meeting.id, occurrenceId: date.id });
    return initialPanel === "link" || shared ? "link" : null;
  });
  const [takeBack, setTakeBack] = useState(""); // the person whose invitation is looked at
  const [sure, setSure] = useState(false);
  const close = () => setSheet(null);

  const here = { company, id: meeting.id, occurrence: date.id };
  const join = () => router.push({ pathname: "/meeting/join", params: here });
  // A notice or a row with Join wants the check at once. Too early, the page of the meeting stays
  const [joinsAtOnce] = useState(initialPanel === "join" && open && meeting.canJoin);
  const joinNow = useEffectEvent(join);
  useEffect(() => {
    if (joinsAtOnce) joinNow();
  }, [joinsAtOnce]);

  // --- Change something -------------------------------------------------------------------------------------
  const failed = useRef("");
  useEffect(() => {
    if (!problem) return;
    say(
      problem.refresh
        ? { kind: "failed", title: "The meeting was changed", detail: "It is loaded again. Look at it, then try again." }
        : { kind: "failed", title: failed.current, detail: problemWords(problem) },
    );
  }, [problem, say]);
  async function act(send: Promise<boolean>, done: AppMessage | null, failedTitle: string) {
    failed.current = failedTitle;
    const saved = await send;
    close();
    setTakeBack("");
    setSure(false);
    if (saved && done) say(done);
  }
  /** The server gets only what changed. */
  const change = (patch: Partial<MeetingForm>, done: AppMessage, failedTitle: string) => {
    const form = meetingEditForm(meeting, Date.now());
    void act(actions.save(meeting, form, { ...form, ...patch }), done, failedTitle);
  };

  // --- Words ------------------------------------------------------------------------------------------------
  const chat = w.conversations?.find(({ id }) => id === meeting.conversationId);
  const nameOf = useMeetingNames();
  const personName = (id: string) => nameOf(id) ?? "Former member";
  const isHost = meeting.organizerId === me;
  const recurring = meeting.kind === "recurring";
  const canManage = meeting.canManage && !cancelled && !ended;
  // After the end the list still says who came, was not let in or was removed
  const seesGuests = canManage || (ended && !cancelled && (isHost || meeting.canManage));
  const callKind = date.callKind ?? meeting.callKind;
  const when = spanWords(date, zone, now);
  const answer = date.response ?? "needs_action";
  const calls = date.callIds?.length ? date.callIds : date.callId ? [date.callId] : [];
  const parts = calls.length > 1;
  // Of the last part. The other parts read their own
  const minutes = useMeetingMinutes(company, calls[0] ?? "", ended && !cancelled, { occurrenceId: date.id });
  const minutesState = minutes.minutes?.state;
  const toRead = !!minutesState && ["listening", "writing", "ready", "failed"].includes(minutesState);

  const dated = new Map(date.answers?.map((one) => [one.userId, one.response]));
  const people = meeting.invitees
    .map((one) => ({
      id: one.userId,
      name: one.userId === me ? "You" : personName(one.userId),
      host: one.role === "organizer",
      answer: dated.get(one.userId) ?? one.response,
    }))
    .sort(
      (a, b) =>
        Number(b.host) - Number(a.host) || Number(b.id === me) - Number(a.id === me) || a.name.localeCompare(b.name),
    );
  const guest = people.find(({ id }) => id === takeBack);
  const seats = date.capacity ?? meeting.capacity;

  // --- Other pages ------------------------------------------------------------------------------------------
  const openChat = () => {
    // The chat page shows only the selected chat
    w.select(meeting.conversationId);
    router.push({ pathname: "/chat/[id]", params: { id: meeting.conversationId, company } });
  };
  const openRecap = (call: string) => router.push({ pathname: "/meeting/recap", params: { ...here, call } });

  const notices: NoticeProps[] = [];
  if (view.stale)
    notices.push({
      kind: "red",
      text: "This meeting could not be updated. You see what was loaded before.",
      action: { label: "Try again", onPress: () => void load() },
    });
  const { nextSeriesId } = meeting;
  if (nextSeriesId)
    notices.push({
      text: "This meeting was changed. The coming dates are in the new one.",
      action: {
        label: "Open the new one",
        onPress: () => router.push({ pathname: "/meeting/[id]", params: { company, id: nextSeriesId, occurrence: "" } }),
      },
    });
  if (otherDate) notices.push({ text: "The date you opened is not in this meeting any more. Here is another date of it." });
  if (cancelled)
    notices.push({
      icon: icons.close,
      text:
        recurring && meeting.state === "scheduled"
          ? "This date was cancelled. The other dates stay."
          : "This meeting was cancelled.",
    });
  else if (ended) notices.push({ icon: icons.done, text: "This meeting is over." });
  else {
    if (date.overridden) notices.push({ icon: icons.date, text: "This date was moved. You see the new time." });
    if (date.canTakeOver)
      notices.push({
        text: "The organizer is no longer here.",
        action: { label: "Take over", spokenLabel: "Take over this meeting", onPress: () => setSheet("takeOver") },
      });
  }

  const strip =
    open && meeting.canJoin ? (
      <ActionStrip aboveTabs>
        <Button
          kind="primary"
          label="Join meeting"
          spokenLabel={`Join ${meeting.title}`}
          icon={icons.next}
          iconAfter
          testID="meeting-join"
          onPress={join}
        />
      </ActionStrip>
    ) : cancelled ? undefined : ended ? (
      // Nobody spoke: there is nothing to read, and the row below says so
      calls.length && minutesState !== "none" ? (
        <ActionStrip aboveTabs>
          <Button
            kind="primary"
            label={toRead ? "See minutes" : "See recap"}
            icon={toRead ? icons.minutes : icons.notes}
            testID="meeting-recap"
            onPress={() => openRecap(calls[0])}
          />
        </ActionStrip>
      ) : undefined
    ) : !meeting.invited ? (
      <ActionStrip aboveTabs note="You are not invited. Ask the host, then you can join." noteIcon={icons.info}>
        {null}
      </ActionStrip>
    ) : open ? undefined : (
      <ActionStrip aboveTabs note={`You can join from ${joinFromWords(date.startAt, zone, now)}`} noteIcon={icons.time}>
        {null}
      </ActionStrip>
    );

  if (sheet === "chat")
    return (
      <OutsideChat
        company={company}
        meetingId={meeting.id}
        occurrenceId={date.id}
        title={meeting.title}
        onBack={close}
        onGroupChat={chat ? openChat : undefined}
      />
    );
  return (
    <PageFrame
      {...page}
      title={meeting.title}
      subtitle={`${chat?.kind === "dm" ? "One to one" : "Group"} ${callKind === "audio" ? "audio" : "video"} meeting`}
      actions={[
        ...(canManage
          ? [
              {
                icon: icons.edit,
                label: "Edit",
                testID: "meeting-edit",
                onPress: () => router.push({ pathname: "/meeting/new", params: { company, id: meeting.id } }),
              },
            ]
          : []),
        { icon: icons.moreActions, label: "More", testID: "meeting-more", onPress: () => setSheet("more") },
      ]}
      onRefresh={onRefresh}
      refreshing={refreshing}
      strip={strip}
    >
      {!cancelled && !ended && (open || sheet === "people") ? (
        <WaitingPeople
          company={company}
          meetingId={meeting.id}
          occurrenceId={date.id}
          userId={me}
          nameOf={personName}
          open={sheet === "people"}
          onOpen={() => setSheet("people")}
          onClose={close}
          style={styles.waiting}
        />
      ) : null}
      {notices.length ? (
        <View style={styles.notices}>
          {notices.map((notice) => (
            <Notice key={notice.text} {...notice} />
          ))}
        </View>
      ) : null}

      <View testID="meeting-facts" style={styles.facts}>
        <FactRow icon={icons.date} label="When" value={when} />
        {organizerTimeLabel(date, zone) ? (
          <FactRow
            icon={icons.internet}
            label="Host's time"
            value={`${spanWords(date, date.timeZone, now)}, ${zoneName(date.timeZone)}`}
          />
        ) : null}
        {recurring ? <FactRow icon={icons.repeat} label="Repeats" value={repeatWords(meeting.recurrence)} /> : null}
        <FactRow icon={icons.person} label="Host" value={`${personName(meeting.organizerId)}${isHost ? " (you)" : ""}`} />
        {chat ? (
          <FactRow icon={icons.chat} label="Chat" value={conversationDisplayName(chat, work?.people ?? [])} />
        ) : null}
        {meeting.kind === "instant" ? null : (
          <FactRow
            icon={icons.inbox}
            label="Remind"
            value={reminderWords(meeting.reminderMinutes)}
            action={canManage ? "Change" : undefined}
            onPress={canManage ? () => setSheet("remind") : undefined}
          />
        )}
        {meeting.invited && !isHost && !cancelled ? (
          <FactRow
            icon={icons.question}
            label="Your answer"
            value={answerWords[answer]}
            action={date.canRsvp ? "Change" : undefined}
            onPress={date.canRsvp ? () => setSheet("answer") : undefined}
          />
        ) : null}
      </View>
      {meeting.description.trim() ? (
        <Text selectable testID="meeting-text" style={styles.long}>
          {meeting.description.trim()}
        </Text>
      ) : null}

      <View style={styles.tiles}>
        {canManage ? (
          <Tile
            kind="action"
            label="Invite people"
            icon={icons.invite}
            style={styles.tile}
            testID="meeting-invite"
            onPress={() => setSheet("invite")}
          />
        ) : null}
        {canManage ? (
          <Tile
            kind="action"
            label="Share link"
            icon={icons.guestLink}
            style={styles.tile}
            testID="meeting-link"
            onPress={() => setSheet("link")}
          />
        ) : null}
        <Tile
          kind="action"
          label="Open chat"
          icon={icons.chat}
          style={styles.tile}
          testID="meeting-chat"
          onPress={openChat}
        />
      </View>

      {ended && calls.length ? (
        <>
          <SectionTitle title="After the meeting" />
          <MinutesRow first tools={minutes} part={parts ? calls.length : undefined} onOpen={() => openRecap(calls[0])} />
          {calls.slice(1).map((id, at) => (
            <MinutesOfPart
              key={id}
              company={company}
              call={id}
              occurrenceId={date.id}
              part={calls.length - at - 1}
              first={false}
              onOpen={() => openRecap(id)}
            />
          ))}
          <ListRow
            first={!parts && !hasMinutesRow(minutes)}
            lead={<IconBox icon={icons.record} />}
            title="Recordings"
            testID="meeting-recordings"
            onPress={() => setSheet("recordings")}
          />
        </>
      ) : null}

      <SectionTitle title={`People, ${people.length}`} />
      {canManage && seats && people.length > seats ? (
        <View style={styles.notice}>
          <Notice text={seatWords(seats)} />
        </View>
      ) : null}
      <View testID="meeting-people">
        {people.map((person, at) => {
          const look = person.host ? "host" : person.answer;
          return (
            <ListRow
              key={person.id}
              first={!at}
              lead={<Avatar decorative size={avatar.row} person={{ id: person.id, name: personName(person.id) }} />}
              title={person.name}
              spokenLabel={`${person.name}, ${LOOK[look].word}`}
              trail={<AnswerWord of={look} />}
              onPress={canManage && !person.host ? () => setTakeBack(person.id) : undefined}
            />
          );
        })}
      </View>
      {recurring && !date.answers ? <Text style={styles.under}>Answers for the whole series.</Text> : null}
      {seesGuests ? (
        <View style={styles.guests}>
          <ListRow
            first
            lead={<IconBox icon={icons.guestLink} box={avatar.row} />}
            title="Guests"
            second={ended ? "Who came and who did not" : "Who waits and who is in the meeting"}
            testID="meeting-guests"
            onPress={() => setSheet("guests")}
          />
        </View>
      ) : null}

      {sheet === "more" ? (
        <MeetingMoreSheet
          meeting={meeting}
          date={date}
          cancelled={cancelled}
          ended={ended}
          host={isHost}
          onChoose={(action) => {
            if (action !== "file") setSheet(action);
            else void act(actions.shareFile(date), null, "The calendar file did not open");
          }}
          onClose={close}
        />
      ) : null}
      {sheet === "answer" ? (
        <AnswerSheet
          answer={answer}
          when={when}
          recurring={recurring}
          busy={!!busy}
          onAnswer={(next, allDates) =>
            void act(
              actions.answer(date, next, allDates),
              { kind: "done", title: SAID[next], detail: recurring ? (allDates ? "For all dates without an answer of their own" : "Only for this date") : undefined },
              "Answer not saved",
            )
          }
          onClose={close}
        />
      ) : null}
      <ReminderSheet
        open={sheet === "remind"}
        value={meeting.reminderMinutes}
        busy={!!busy}
        onChange={(reminderMinutes) => {
          if (reminderMinutes === meeting.reminderMinutes) close();
          else
            change(
              { reminderMinutes },
              { kind: "done", title: "Reminder saved", detail: "For all people of this meeting" },
              "Reminder not saved",
            );
        }}
        onClose={close}
      />
      {sheet === "move" ? (
        <MoveDateSheet
          company={company}
          occurrence={date}
          zone={zone}
          onSaved={() => {
            close();
            void load();
            say({ kind: "done", title: "Date moved", detail: "All invited people are told." });
          }}
          onClose={close}
        />
      ) : null}
      {sheet === "invite" ? (
        <InvitePeopleSheet
          company={company}
          meetingId={meeting.id}
          conversationId={meeting.conversationId}
          capacity={date.capacity}
          people={work?.people}
          onSaved={() => {
            close();
            void load();
            say({ kind: "done", title: "People invited", detail: "The invitation is in their Inbox." });
          }}
          onClose={close}
        />
      ) : null}
      {sheet === "organizer" ? (
        <OrganizerSheet
          company={company}
          meeting={meeting}
          people={work?.people}
          busy={!!busy}
          onGive={(to, name) =>
            void act(
              actions.giveTo(meeting, to),
              { kind: "done", title: "Organizer changed", detail: `${name} has the meeting now.` },
              "Organizer not changed",
            )
          }
          onClose={close}
        />
      ) : null}
      {sheet === "link" && canManage ? (
        <HostLinkSheet
          company={company}
          meetingId={meeting.id}
          occurrenceId={date.id}
          title={meeting.title}
          endAt={date.endAt}
          onInvitePeople={() => setSheet("invite")}
          onClose={close}
        />
      ) : null}
      {sheet === "guests" && seesGuests ? (
        <GuestListSheet company={company} meetingId={meeting.id} occurrenceId={date.id} onClose={close} />
      ) : null}

      <ConfirmSheet
        open={sheet === "cancelDate"}
        title="Cancel this date?"
        detail={`${when}. The other dates stay. All invited people are told.`}
        confirmLabel="Cancel this date"
        cancelLabel="Keep it"
        danger
        busy={!!busy}
        busyLabel="Cancelling…"
        onClose={close}
        onConfirm={() =>
          void act(
            actions.cancel(date, false),
            { kind: "done", title: "Date cancelled", detail: "All invited people are told." },
            "Date not cancelled",
          )
        }
      />
      <ConfirmSheet
        open={sheet === "cancelMeeting"}
        title={recurring ? "Cancel all coming dates?" : "Cancel this meeting?"}
        detail={`${recurring ? "Dates that are over stay in Past." : `${when}.`} All invited people are told.`}
        confirmLabel="Cancel meeting"
        cancelLabel="Keep it"
        danger
        busy={!!busy}
        busyLabel="Cancelling…"
        onClose={close}
        onConfirm={() =>
          void act(
            actions.cancel(date, true),
            { kind: "done", title: "Meeting cancelled", detail: "All invited people are told." },
            "Meeting not cancelled",
          )
        }
      />
      <ConfirmSheet
        open={sheet === "takeOver"}
        title="Take over this meeting?"
        detail="You become its organizer. You can then change the coming dates and invite people."
        confirmLabel="Take over"
        confirmIcon={icons.reviewer}
        busy={!!busy}
        onClose={close}
        onConfirm={() =>
          void act(actions.takeOver(date), { kind: "done", title: "You are the organizer now" }, "Not taken over")
        }
      />
      <Sheet open={!!guest && !sure} title={guest?.name ?? ""} onClose={() => setTakeBack("")}>
        <MenuRow
          icon={icons.rejectPerson}
          label="Take back the invitation"
          danger
          testID="meeting-take-back"
          onPress={() => setSure(true)}
        />
      </Sheet>
      <ConfirmSheet
        open={!!guest && sure}
        title={`Take back the invitation of ${guest?.name ?? ""}?`}
        detail={`${recurring ? "It counts for all coming dates. " : ""}This person stays in the chat, but cannot join the meeting.`}
        confirmLabel="Take back"
        danger
        busy={!!busy}
        onClose={() => {
          setSure(false);
          setTakeBack("");
        }}
        onConfirm={() => {
          const name = guest?.name ?? "";
          const { inviteeIds } = meetingEditForm(meeting, now);
          change(
            { inviteeIds: inviteeIds.filter((id) => id !== takeBack) },
            { kind: "done", title: "Invitation taken back", detail: name },
            "Invitation not taken back",
          );
        }}
      />

      {sheet === "polls" ? (
        <OutsidePolls company={company} meetingId={meeting.id} occurrenceId={date.id} onClose={close} />
      ) : null}
      {sheet === "recordings" ? (
        <Sheet open title="Recordings" onClose={close}>
          <RecordingsList
            company={company}
            conversationId={meeting.conversationId}
            occurrenceId={date.id}
            recapLabel={!parts && minutesState === "ready" ? minutesTitle({ state: minutesState }) : undefined}
            onRecap={(id) => {
              close();
              openRecap(id);
            }}
          />
        </Sheet>
      ) : null}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  waiting: { paddingHorizontal: space.lg, marginTop: space.md },
  notices: { paddingHorizontal: space.lg, gap: space.md, marginVertical: space.md },
  facts: { borderBottomWidth: border.line, borderBottomColor: color.line },
  long: { ...text.longText, color: color.ink, paddingHorizontal: space.lg, paddingTop: space.wide },
  tiles: { paddingTop: space.wide, paddingHorizontal: space.lg, flexDirection: "row", flexWrap: "wrap", gap: space.near },
  tile: { flexGrow: 1, flexBasis: 90 }, // three in a line; with large text the last one goes under
  notice: { paddingHorizontal: space.lg, paddingBottom: space.md },
  answer: { flexDirection: "row", alignItems: "center", gap: space.snug },
  word: { ...text.noteStrong, flexShrink: 1 },
  under: { ...text.note, color: color.sub, paddingTop: space.sm, paddingHorizontal: space.lg },
  guests: { paddingVertical: space.lg },
});
