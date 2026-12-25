// M9-T06: New meeting: with one person or a group, one time, repeating or now. What is written is kept until the
// meeting is made, and the same form is sent with the same key, so a second try never makes a second meeting.
import { router, usePreventRemove } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { wallTimeIn, type Meeting, type MeetingForm, type MeetingKind } from "../../../../shared/communication/meetings";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { dayLabel } from "../../ui/MonthGrid";
import { Notice } from "../../ui/Notice";
import { PersonPicker } from "../../ui/PersonPicker";
import { ScreenState } from "../../ui/ScreenState";
import { color, space, text } from "../../ui/theme";
import { timeLabel } from "../../ui/TimeField";
import { useClock } from "../home/useClock";
import { isOffline, PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useAsksItself } from "../shell/unsavedForm";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { answerLost, directChat, makeDirectChat, makeGroupChat } from "./meetingChat";
import { MeetingChatField } from "./MeetingChatField";
import { MeetingFields } from "./MeetingFields";
import { meetingIssues } from "./meetingFormCheck";
import { problemOf, problemWords } from "./meetingProblem";
import { typeWords, whenWords } from "./meetingWords";
import { useFirstIssue } from "./useFirstIssue";
import { deviceTimeZone } from "./useMeetingCalendar";
import { useMeetingForm } from "./useMeetingForm";

const PAGE = { page: "/meeting/new", title: "New meeting", offlineTitle: "A new meeting needs internet" };
const CHAT_FAILED = "The chats did not load. Check your internet, then try again.";
const AUTO_TITLE = /^Call with /; // the app wrote it, so it may change it

type Company = "one" | "group";
const WITH: readonly { value: Company; label: string }[] = [
  { value: "one", label: "One to one" },
  { value: "group", label: "Group" },
];
const WHEN = (["one_time", "recurring", "instant"] satisfies MeetingKind[]).map((value) => ({
  value,
  label: whenWords[value],
}));
const TYPE = (["video", "audio"] as const).map((value) => ({ value, label: typeWords[value] }));

export type NewMeetingScreenProps = {
  conversation?: string; // the chat where the form was opened
  startNow?: boolean;
};

export function NewMeetingScreen(props: NewMeetingScreenProps) {
  const w = useWorkspace();
  // Without internet the data can go away for a moment: the form stays
  const live = w.work?.company.id === w.company ? w.work : null;
  const [known, setKnown] = useState<WorkData | null>(live);
  if (live && live !== known) setKnown(live);
  const work = live ?? (known?.company.id === w.company ? known : null);
  if (!work)
    return (
      <PageFrame {...PAGE}>
        <Loading label="Loading the form" />
      </PageFrame>
    );
  if (work.me.role === "viewer")
    return (
      <PageFrame {...PAGE}>
        <ScreenState
          icon={icons.lock}
          title="You cannot plan meetings"
          detail="With your role you can join meetings. Ask a leader when you need one."
        />
      </PageFrame>
    );
  return <NewMeetingPage key={`${w.company}:${w.session?.user.id}`} {...props} work={work} />;
}

function NewMeetingPage({ conversation, startNow, work }: NewMeetingScreenProps & { work: WorkData }) {
  const w = useWorkspace();
  const { company } = w;
  const me = w.session?.user.id ?? "";
  const { strip } = useConnection();
  const say = useMessage();
  const now = useClock(w.foreground).getTime();
  const [phoneZone] = useState(() => deviceTimeZone(work.company.timezone || "UTC"));
  const [start] = useState((): Partial<MeetingForm> => {
    const chat = w.conversations?.find(({ id }) => id === conversation);
    const peer = chat?.kind === "dm" ? chat.peerId : undefined;
    const name = work.people.find(({ id }) => id === peer)?.name ?? chat?.peerName;
    return {
      ...(startNow ? { kind: "instant" as const } : {}),
      ...(chat ? { conversationId: chat.id } : {}),
      ...(peer ? { inviteeIds: [peer], title: name ? `Call with ${name}` : "" } : {}),
    };
  });
  const [made, setMade] = useState<Meeting | null>(null);
  const meeting = useMeetingForm({
    company,
    userId: me,
    people: work.people,
    zone: phoneZone,
    date: wallTimeIn(now, phoneZone).slice(0, 10),
    start,
    onScheduled: (saved) => {
      if (saved.kind !== "instant") say({ kind: "done", title: "Meeting scheduled", detail: "All invited people are told." });
      setMade(saved);
    },
  });
  const { form, set, rooms, roster, refusal } = meeting;

  // --- Who, and in which chat -------------------------------------------------------------------------------
  const [chosen, setChosen] = useState<Company | null>(null); // null: the chat says it
  const chatKind = (rooms ?? w.conversations ?? []).find(({ id }) => id === form.conversationId)?.kind;
  const one = chosen ? chosen === "one" : chatKind === "dm";
  const [makeNew, setMakeNew] = useState(false);
  const [onlyOne, setOnlyOne] = useState(false); // asks before several people become one
  const people = work.people
    .filter(({ id, active }) => active && id !== me)
    .map(({ id, name, title }) => ({ id, name, detail: title || undefined }));
  const autoTitle = !form.title.trim() || AUTO_TITLE.test(form.title);
  function withOne(id: string) {
    const name = people.find((person) => person.id === id)?.name;
    set({
      inviteeIds: id ? [id] : [],
      conversationId: id ? directChat(rooms ?? [], id) : "",
      ...(autoTitle ? { title: name ? `Call with ${name}` : "" } : {}),
    });
    setChosen("one");
    setMakeNew(false);
  }
  function withGroup() {
    setChosen("group");
    set({ conversationId: "", ...(autoTitle ? { title: "" } : {}) });
  }

  // --- What is missing or wrong -----------------------------------------------------------------------------
  const issues = meetingIssues(form, now);
  if (!form.inviteeIds.length)
    issues.unshift(
      one
        ? { field: "people", note: "Person is missing", error: "Choose the person.", missing: true }
        : { field: "people", note: "People are missing", error: "Choose at least one person.", missing: true },
    );
  const noChat = !form.conversationId || (!!rooms && !meeting.labels.has(form.conversationId));
  if (meeting.roomError || roster.error)
    issues.push({ field: "chat", note: "The chats did not load", error: CHAT_FAILED, missing: true });
  else if (!one && !makeNew && noChat)
    issues.push({ field: "chat", note: "Meeting chat is missing", error: "Choose the chat of the meeting.", missing: true });
  else if (!one && !makeNew && meeting.unavailable)
    issues.push({
      field: "chat",
      note: "Somebody is not in the chat",
      error: "Not all chosen people are in this chat. Choose another chat.",
    });
  const { scroll, content, errors, onPlace, show, reset } = useFirstIssue(issues);
  const readAgain = () => {
    if (meeting.roomError) meeting.retryRooms();
    if (roster.error) roster.retry();
  };

  // --- Send -------------------------------------------------------------------------------------------------
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const making = useRef(false);
  const lost = useRef(false); // a new group chat may be there, but no answer came
  const [chatBusy, setChatBusy] = useState(false);
  const loading = !!form.conversationId && !makeNew && (roster.loading || (!rooms && !meeting.roomError));
  const busy = meeting.busy || chatBusy || !!made;

  async function send() {
    if (show()) return;
    if (isOffline(strip)) {
      say({ kind: "failed", title: "No internet", detail: "Your text stays here. Try again when you are online." });
      return;
    }
    if (one ? !noChat && !meeting.unavailable : !makeNew) {
      await meeting.submit();
      return;
    }
    if (making.current) return;
    making.current = true;
    setChatBusy(true);
    try {
      const invited = people.filter(({ id }) => form.inviteeIds.includes(id));
      const room = one
        ? await makeDirectChat(company, form.inviteeIds[0])
        : await makeGroupChat(company, invited, rooms ?? [], lost.current);
      lost.current = false;
      if (!alive.current) return;
      set({ conversationId: room });
      setMakeNew(false);
      meeting.retryRooms();
      void Promise.resolve(w.refresh()).catch(() => {}); // the list of chats says itself when it did not load
      await meeting.submit(room);
    } catch (error) {
      lost.current ||= answerLost(error);
      say({
        kind: "failed",
        title: "The chat for the meeting was not made",
        detail: answerLost(error) ? "Check your internet, then try again." : problemWords(problemOf(error, "Try again.")),
      });
    } finally {
      making.current = false;
      setChatBusy(false);
    }
  }
  useEffect(() => {
    if (refusal)
      say({
        kind: "failed",
        title: "The meeting was not made",
        detail: refusal.code ? problemWords(refusal) : "We got no answer. Try again is safe: it never makes a second meeting.",
      });
  }, [refusal, say]);

  // --- Leave ------------------------------------------------------------------------------------------------
  useAsksItself();
  const [leaving, setLeaving] = useState<{ repeat: () => void } | null>(null);
  const freePage = usePreventRemove(meeting.changed && !made, ({ repeat }) => setLeaving({ repeat }));
  const left = useRef(false);
  useEffect(() => {
    if (!made || left.current) return;
    left.current = true;
    freePage();
    if (made.kind === "instant")
      router.replace({
        pathname: "/meeting/[id]",
        params: { company, id: made.id, occurrence: made.occurrences[0]?.id ?? "", panel: "join" },
      });
    else if (router.canGoBack()) router.back();
    else router.dismissTo({ pathname: "/meetings", params: { company } });
  }, [made, freePage, company]);

  const instant = form.kind === "instant";
  const summary = instant
    ? `Starts now, ${form.durationMinutes} min`
    : `${dayLabel(form.date).replace(/ \d{4}$/, "")}, ${timeLabel(form.time)}, ${form.durationMinutes} min`;
  return (
    <PageFrame
      {...PAGE}
      scroll={false}
      strip={
        <ActionStrip note={issues[0]?.note ?? summary} noteIcon={issues.length ? icons.record : icons.time}>
          <Button
            kind="primary"
            label={instant ? "Start meeting" : "Schedule meeting"}
            icon={instant ? icons.meetings : icons.newMeeting}
            busy={busy || loading}
            busyLabel={busy ? (instant ? "Starting…" : "Scheduling…") : "Loading…"}
            testID="meeting-send"
            onPress={() => void send()}
          />
        </ActionStrip>
      }
    >
      <ScrollView
        ref={scroll}
        style={styles.fill}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        testID="new-meeting"
      >
        <View ref={content} collapsable={false} style={styles.all}>
          {meeting.restored ? (
            <Notice
              text="You did not finish this meeting. Your text is here again."
              action={{
                label: "Start new",
                spokenLabel: "Start a new meeting",
                onPress: () => {
                  meeting.discard();
                  setChosen(null);
                  setMakeNew(false);
                  reset();
                },
              }}
            />
          ) : null}
          <View>
            <Text style={styles.label}>Who is it with?</Text>
            <ChoiceSwitch
              label="Who is it with?"
              options={WITH}
              value={one ? "one" : "group"}
              onChange={(next) => {
                if ((next === "one") === one) return;
                if (next === "group") withGroup();
                else if (form.inviteeIds.length > 1) setOnlyOne(true);
                else withOne(form.inviteeIds[0] ?? "");
              }}
            />
          </View>
          <MeetingFields
            form={form}
            set={set}
            errors={errors}
            onPlace={onPlace}
            now={now}
            phoneZone={phoneZone}
            companyZone={work.company.timezone || phoneZone}
            people={
              one ? (
                <PersonPicker
                  key="one"
                  label="Person"
                  required
                  people={people}
                  value={form.inviteeIds}
                  onChange={([id = ""]) => withOne(id)}
                  help="The meeting belongs to your private chat with this person."
                  error={errors.people}
                />
              ) : (
                <PersonPicker
                  key="group"
                  label="People"
                  required
                  multiple
                  people={people}
                  value={form.inviteeIds}
                  onChange={(inviteeIds) => set({ inviteeIds })}
                  placeholder="Add people"
                  icon={icons.invite}
                  error={errors.people}
                />
              )
            }
            when={
              <View>
                <Text style={styles.label}>When</Text>
                <ChoiceSwitch label="When" options={WHEN} value={form.kind} onChange={(kind) => set({ kind })} />
              </View>
            }
          >
            <View>
              <Text style={styles.label}>Type</Text>
              <ChoiceSwitch label="Type" options={TYPE} value={form.callKind} onChange={(callKind) => set({ callKind })} />
            </View>
            <View ref={(view) => onPlace("chat", view)} collapsable={false} style={styles.chat}>
              {one ? null : (
                <MeetingChatField
                  company={company}
                  rooms={rooms}
                  labels={meeting.labels}
                  people={form.inviteeIds}
                  value={form.conversationId}
                  makeNew={makeNew}
                  error={errors.chat}
                  onOpen={() => {
                    readAgain();
                    return !meeting.roomError;
                  }}
                  onChange={(room) => {
                    set({ conversationId: room });
                    setMakeNew(!room);
                  }}
                />
              )}
              {meeting.roomError || roster.error ? (
                <Notice kind="red" text={CHAT_FAILED} action={{ label: "Try again", onPress: readAgain }} />
              ) : null}
            </View>
          </MeetingFields>
        </View>
      </ScrollView>

      <ConfirmSheet
        open={onlyOne}
        title="Meet with one person?"
        detail="The chosen people are taken off. Then you choose one person."
        confirmLabel="One to one"
        cancelLabel="Keep the group"
        onConfirm={() => {
          setOnlyOne(false);
          withOne("");
        }}
        onClose={() => setOnlyOne(false)}
      />
      <ConfirmSheet
        open={!!leaving}
        title="Leave this form?"
        detail="The meeting is not made yet. Your text is kept until you close the app."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={() => {
          meeting.keep();
          setLeaving(null);
          leaving?.repeat();
        }}
        onClose={() => setLeaving(null)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1 },
  all: { paddingTop: space.lg, paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.xl },
  label: { ...text.label, color: color.ink, marginBottom: space.sm },
  chat: { gap: space.md },
});
