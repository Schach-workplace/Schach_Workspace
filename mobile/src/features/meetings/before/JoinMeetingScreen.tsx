// M9-T09.3 and .4: the page before a meeting, for a group and for one to one: own picture, microphone, camera,
// sound, a test, and Join now. It stays open while the person waits for the host.
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { AppState, Linking, StyleSheet, Text, View } from "react-native";
import type { MeetingCallKind } from "../../../../../shared/communication/meetingLobby";
import { wallTimeIn } from "../../../../../shared/communication/meetings";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { MicLevel } from "../../../ui/MicLevel";
import { Notice } from "../../../ui/Notice";
import { OnOff } from "../../../ui/OnOff";
import { PermissionCard } from "../../../ui/PermissionCard";
import { RadioRow } from "../../../ui/RadioRow";
import { Sheet } from "../../../ui/Sheet";
import { border, color, size, space, stroke, text } from "../../../ui/theme";
import { timeLabel } from "../../../ui/TimeField";
import { useCallFacts } from "../../calls/engine/useCallFacts";
import { ConsentSheet } from "../../calls/incoming/ConsentSheet";
import { firstName } from "../../calls/parts/callTime";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { OwnPicture } from "./OwnPicture";
import { useMeetingNames } from "../useCompanyPeople";
import { useDevicePreview } from "./useDevicePreview";
import { useJoinMeeting } from "./useJoinMeeting";
import { soundWords, useSoundChoice } from "./useSoundChoice";
import { WaitingPart, type WaitingPartProps } from "./WaitingPart";

export type JoinMeetingScreenProps = {
  company: string;
  meetingId: string;
  occurrenceId: string;
  conversationId: string;
  title: string;
  startAt: string; // the start of this date, as the server gives it
  zone: string; // the time zone of the phone
  oneToOne: boolean;
  roomKind?: MeetingCallKind; // "audio": no camera at all
  hostName?: string; // the host of this date
  callId?: string; // the call of this date, when it already runs
  mayBeOver?: boolean; // true: `callId` may be an old call. The server is asked for the one to join
  onJoined: (conversationId: string) => void;
  onClose: () => void; // the request was taken back, the page can go away
};

/** The route gives it a key of company, meeting and date. */
export function JoinMeetingScreen({
  company,
  meetingId,
  occurrenceId,
  conversationId,
  title,
  startAt,
  zone,
  oneToOne,
  roomKind = "video",
  hostName,
  callId,
  mayBeOver = false,
  onJoined,
  onClose,
}: JoinMeetingScreenProps) {
  const w = useWorkspace();
  const me = w.session?.user;
  const [microphone, setMicrophone] = useState(true);
  const [choosingSound, setChoosingSound] = useState(false);
  const [openedAt] = useState(() => Date.now());
  const sound = useSoundChoice(me?.id ?? "", roomKind);
  const preview = useDevicePreview({ microphone, earpiece: sound.route === "earpiece" });
  const join = useJoinMeeting({
    company,
    meetingId,
    occurrenceId,
    conversationId,
    roomKind,
    callId: mayBeOver ? undefined : callId,
    onJoined,
    onClose,
    releasePreview: preview.release,
  });
  const here = usePeopleHere(company, callId);
  const openSettings = useSettings(join.testAgain);

  const micBlocked = join.check?.microphone === "blocked";
  const cameraProblem = join.camera ? join.check?.camera : undefined;
  const host = hostName ? firstName(hostName) : "the host";
  const start = Date.parse(startAt);
  const clock = timeLabel(wallTimeIn(start, zone).slice(11));
  const state = stateOf(join, host);

  const cameraRuns = join.camera && !!join.check && !join.check.audioOnly && (join.check.ok || micBlocked);
  const picture = !join.camera
    ? { title: "Your camera is off", detail: "Turn it on to check how you look." }
    : cameraProblem
      ? { title: "Your camera does not work here", detail: "Others will see your initials." }
      : join.checking
        ? { title: "Starting your camera", detail: "One moment." }
        : { title: "Your camera is off now", detail: "It starts again when you join." };

  const turnMicrophone = (on: boolean) => {
    if (micBlocked) {
      openSettings();
      return;
    }
    void preview.release();
    setMicrophone(on);
    join.setMuted(!on);
  };

  return (
    <PageFrame
      page="/meeting/join"
      id={meetingId}
      title={title}
      subtitle={`${oneToOne ? "One to one" : "Group meeting"}, ${start > openedAt ? "starts" : "started"} at ${clock}`}
      onBack={join.close}
      strip={<JoinStrip join={join} micBlocked={micBlocked} here={here} />}
      testID="join-meeting"
    >
      <View style={styles.picture}>
        {state ? (
          <WaitingPart {...state} />
        ) : (
          <OwnPicture
            person={{ id: me?.id ?? "", name: me?.name ?? "" }}
            camera={cameraRuns}
            title={picture.title}
            detail={picture.detail}
          />
        )}
      </View>

      <Problems>
        {join.notice ? <Notice kind="red" text={join.notice} /> : null}
        {join.accessError && !join.ended ? <Notice kind="red" text={join.accessError} /> : null}
        {join.check && !join.check.ok && !micBlocked ? (
          <Notice kind="red" text={join.check.blocking} action={{ label: "Test again", onPress: join.testAgain }} />
        ) : null}
        {micBlocked ? (
          <PermissionCard
            icon={icons.micOff}
            title="The microphone is off for this app"
            detail="Allow it in the settings of your phone to speak. You can also join without it."
            onOpenSettings={openSettings}
          />
        ) : null}
        {cameraProblem === "blocked" ? (
          <Notice
            icon={icons.cameraOff}
            text="The phone does not allow the camera. You can join without it."
            action={{ label: "Open Settings", spokenLabel: "Open Settings for the camera", onPress: openSettings }}
          />
        ) : null}
        {cameraProblem === "missing" ? (
          <Notice icon={icons.cameraOff} text="We found no camera. You can join without it." />
        ) : null}
      </Problems>

      {join.ended ? null : (
        <>
          <View style={styles.rows}>
            <OnOff
              label="Microphone"
              icon={microphone && !micBlocked ? icons.micOn : icons.micOff}
              value={microphone && !micBlocked}
              detail={
                micBlocked
                  ? "The phone does not allow it"
                  : !microphone
                    ? "Others will not hear you"
                    : preview.heard
                      ? "We can hear you"
                      : "It goes on when you join"
              }
              onChange={turnMicrophone}
              busy={join.busy}
            />
            {roomKind === "video" ? (
              <OnOff
                label="Camera"
                icon={join.camera && !cameraProblem ? icons.cameraOn : icons.cameraOff}
                value={join.camera && !cameraProblem}
                detail={join.camera && !cameraProblem ? "Others will see you" : "Others will see your initials"}
                onChange={(on) => (cameraProblem === "blocked" ? openSettings() : join.setCamera(on))}
                busy={join.busy}
              />
            ) : null}
            <ListRow
              title="Sound"
              lead={<icons.sound size={size.icon} color={color.ink} strokeWidth={stroke.icon} />}
              second={soundWords[sound.route]}
              trail="Change"
              spokenLabel={`Sound, ${soundWords[sound.route]}. Change`}
              onPress={() => setChoosingSound(true)}
              testID="join-sound"
            />
          </View>
          {join.inCall ? null : <SoundTest preview={preview} microphone={microphone && !micBlocked} />}
        </>
      )}

      <Sheet open={choosingSound} title="Where do you want to hear the meeting?" onClose={() => setChoosingSound(false)}>
        {sound.options.map(({ route, label }) => (
          <RadioRow
            key={route}
            label={label}
            selected={route === sound.route}
            onPress={() => {
              void preview.release();
              sound.choose(route);
              setChoosingSound(false);
            }}
          />
        ))}
      </Sheet>
      <ConsentSheet view={join.consent.view} onAnswer={join.consent.answer} />
    </PageFrame>
  );
}

type Join = ReturnType<typeof useJoinMeeting>;

/** What stands in the place of the own picture. null: the picture. */
function stateOf(join: Join, host: string): WaitingPartProps | null {
  if (join.ended) return { icon: icons.notAllowed, title: "You cannot join", detail: join.ended };
  if (join.waiting)
    return {
      icon: icons.approval,
      title: `Waiting for ${host} to let you in`,
      detail: join.longWait
        ? "Nobody has answered yet. You can also call or write to the host. Keep this page open."
        : "The host can see that you are asking. Keep this page open.",
      moving: true,
    };
  if (join.limited)
    return {
      icon: icons.rejectPerson,
      title: "The host did not let you in",
      detail: "You asked five times. Call the host or write a message, then come back.",
    };
  if (join.turnedAway === "removed")
    return { icon: icons.removedPerson, title: "The host took you out", detail: "You can ask to join again." };
  if (join.turnedAway === "rejected")
    return { icon: icons.rejectPerson, title: "The host did not let you in", detail: "You can ask again." };
  return null;
}

/** One line about what happens next, and the one main button. */
function JoinStrip({ join, micBlocked, here }: { join: Join; micBlocked: boolean; here: string }) {
  if (join.limited && !join.waiting) return null;
  if (join.ended)
    return (
      <ActionStrip>
        <Button label="Go back" icon={icons.back} onPress={join.close} />
      </ActionStrip>
    );
  if (join.inCall)
    return (
      <ActionStrip note="You are in another call." noteIcon={icons.call}>
        <Button kind="primary" label="Leave the other call" icon={icons.leave} onPress={join.leaveOtherCall} />
      </ActionStrip>
    );
  if (join.waiting)
    return (
      <ActionStrip>
        <Button
          label="Stop waiting"
          icon={icons.close}
          busy={join.busy}
          onPress={() => void join.stopWaiting()}
          testID="join-stop-waiting"
        />
      </ActionStrip>
    );
  if (join.accessError)
    return (
      <ActionStrip>
        <Button kind="primary" label="Try again" icon={icons.retry} onPress={join.retry} />
      </ActionStrip>
    );
  if (join.turnedAway) {
    // In steps of 5 seconds, so that a screen reader does not count aloud
    const wait = Math.ceil(join.retryIn / 5) * 5;
    return (
      <ActionStrip note={wait ? `You can ask again in ${wait} seconds.` : undefined} noteIcon={icons.time}>
        <Button
          kind="primary"
          label="Ask again"
          icon={icons.raiseHand}
          busy={join.busy}
          busyLabel="Asking…"
          onPress={() => join.join()}
          testID="join-ask-again"
        />
      </ActionStrip>
    );
  }
  if (join.handoff)
    return (
      <ActionStrip note="You are in this meeting on another device." noteIcon={icons.thisPhone}>
        <Button
          kind="primary"
          label="Move here"
          busy={join.busy || join.checking}
          busyLabel="Moving…"
          onPress={() => join.join({ via: "handoff" })}
          testID="join-move-here"
        />
      </ActionStrip>
    );
  const asks = !!join.lobby && !join.direct && join.lobby.lobby.lobbyMode === "everyone";
  return (
    <ActionStrip note={here || undefined} noteIcon={icons.people}>
      <Button
        kind="primary"
        label={micBlocked ? "Join without microphone" : asks ? "Ask to join" : "Join now"}
        icon={icons.next}
        iconAfter
        busy={join.busy || join.checking || !join.lobby}
        busyLabel={join.busy ? "Joining…" : "Checking…"}
        onPress={() => join.join({ noMicrophone: micBlocked })}
        testID="join-now"
      />
    </ActionStrip>
  );
}

function SoundTest({ preview, microphone }: { preview: ReturnType<typeof useDevicePreview>; microphone: boolean }) {
  const running = preview.step !== "off";
  return (
    <View style={styles.test}>
      <Button
        label={running ? "Stop the test" : microphone ? "Test sound and microphone" : "Test the sound"}
        icon={running ? icons.stop : icons.speaking}
        onPress={() => (running ? void preview.release() : preview.start())}
        style={styles.testButton}
        testID="join-test"
      />
      {preview.step === "sound" ? (
        <Text accessibilityLiveRegion="polite" style={styles.testWords}>
          You should hear a short tone now.
        </Text>
      ) : null}
      {preview.step === "listening" ? <MicLevel level={preview.level} state="on" /> : null}
      {preview.problem ? <Notice text={preview.problem} /> : null}
    </View>
  );
}

/** The space around the problems, only when there is one. */
function Problems({ children }: { children: ReactNode[] }) {
  return children.some(Boolean) ? <View style={styles.problems}>{children}</View> : null;
}

/** "Aditi, Ananya and Neha are already here." Only people who are really in the call now. */
function usePeopleHere(company: string, callId = ""): string {
  const w = useWorkspace();
  const nameOf = useMeetingNames();
  const { facts } = useCallFacts({ company, callId, active: !!callId });
  if (!facts?.live) return "";
  const names = facts.participants
    .filter(({ userId, state }) => userId !== w.session?.user.id && (state === "media_active" || state === "reconnecting"))
    .flatMap(({ userId }) => nameOf(userId) ?? [])
    .map(firstName);
  if (!names.length) return "";
  if (names.length === 1) return `${names[0]} is already here.`;
  if (names.length > 3) return `${names[0]}, ${names[1]} and ${names.length - 2} more are already here.`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} are already here.`;
}

/** Opens the settings of the phone, and tests again when the person comes back from there. */
function useSettings(onReturn: () => void) {
  const away = useRef(false);
  const back = useEffectEvent(() => {
    if (!away.current) return;
    away.current = false;
    onReturn();
  });
  useEffect(() => {
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") back();
    });
    return () => app.remove();
  }, []);
  return () => {
    away.current = true;
    void Linking.openSettings();
  };
}

const styles = StyleSheet.create({
  picture: { paddingVertical: space.wide, paddingHorizontal: space.lg },
  problems: { paddingHorizontal: space.lg, paddingBottom: space.wide, gap: space.near },
  rows: { borderTopWidth: border.line, borderTopColor: color.line },
  test: { padding: space.lg, gap: space.md },
  testButton: { alignSelf: "center" },
  testWords: { ...text.note, color: color.sub, textAlign: "center" },
});
