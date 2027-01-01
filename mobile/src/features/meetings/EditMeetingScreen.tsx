// M9-T06.6: Edit meeting, with the fields of New meeting. The chat and the type of a meeting stay as they are: the
// server cannot change them. A running series changes from its next date on.
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { PersonPicker } from "../../ui/PersonPicker";
import { ScreenState } from "../../ui/ScreenState";
import { space } from "../../ui/theme";
import { useClock } from "../home/useClock";
import { useLeaveQuestion } from "../milestones/useLeaveQuestion";
import { phoneOffline } from "../shell/connection";
import { PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { MeetingFields } from "./MeetingFields";
import { meetingIssues, previewIssues } from "./meetingFormCheck";
import { problemWords } from "./meetingProblem";
import { seatWords } from "./meetingWords";
import { TakeMinutes } from "./minutes/TakeMinutes";
import { useMeetingNames } from "./useCompanyPeople";
import { useFirstIssue } from "./useFirstIssue";
import { deviceTimeZone } from "./useMeetingCalendar";
import { useEditMeeting } from "./useMeetingForm";

const PAGE = { page: "/meeting/new", title: "Edit meeting", offlineTitle: "Meetings need internet" };

export function EditMeetingScreen({ meetingId }: { meetingId: string }) {
  const w = useWorkspace();
  const { company, work } = w;
  const { strip } = useConnection();
  const say = useMessage();
  const nameOf = useMeetingNames();
  const now = useClock(w.foreground).getTime();
  const [phoneZone] = useState(() => deviceTimeZone("UTC"));
  const [saved, setSaved] = useState(false);
  const edit = useEditMeeting({
    company,
    meetingId,
    people: work?.people,
    onSaved: () => {
      say({ kind: "done", title: "Meeting saved", detail: "All invited people see the change." });
      setSaved(true);
    },
  });
  const { meeting, form, initial, problem, roster, busy } = edit;
  const issues = form ? meetingIssues(form, now, initial ?? undefined) : [];
  // The dates that a running series had already count too
  if (!issues.length && edit.changed) issues.push(...previewIssues(edit.repeatPreview));
  const { scroll, content, errors, onPlace, show } = useFirstIssue(issues);
  const { freePage, question } = useLeaveQuestion(edit.changed && !saved, () => {});

  const left = useRef(false);
  useEffect(() => {
    if (!saved || left.current) return;
    left.current = true;
    freePage();
    if (router.canGoBack()) router.back();
    else router.dismissTo({ pathname: "/meeting/[id]", params: { company, id: meetingId, occurrence: "" } });
  }, [saved, freePage, company, meetingId]);

  if (!meeting || !form)
    return (
      <PageFrame {...PAGE}>
        {problem ? (
          <ScreenState
            icon={icons.meetings}
            title="We could not load this meeting"
            detail={problemWords(problem)}
            action={{ label: "Try again", icon: icons.retry, onPress: () => void edit.load() }}
          />
        ) : (
          <Loading label="Loading the meeting" />
        )}
      </PageFrame>
    );
  if (!meeting.canManage || meeting.state === "cancelled")
    return (
      <PageFrame {...PAGE}>
        <ScreenState
          icon={icons.lock}
          title="You cannot change this meeting"
          detail={meeting.canManage ? "It was cancelled." : "Only its organizer can do that."}
        />
      </PageFrame>
    );

  async function save() {
    if (show()) return;
    if (phoneOffline(strip)) {
      say({ kind: "failed", title: "No internet", detail: "Your text stays here. Try again when you are online." });
      return;
    }
    await edit.submit();
  }

  const known = (id: string) => work?.people.find((person) => person.id === id);
  const people = [
    ...roster.members.map(({ userId }) => ({
      id: userId,
      name: nameOf(userId) ?? edit.labels.get(userId) ?? "Member",
      detail: known(userId)?.title || undefined,
    })),
    // Somebody who left the chat can only be taken off
    ...edit.former
      .filter(({ userId }) => form.inviteeIds.includes(userId))
      .map(({ userId }) => ({ id: userId, name: `${edit.labels.get(userId) ?? "Former member"} (left the chat)` })),
  ];
  const { capacity } = meeting;
  return (
    <PageFrame
      {...PAGE}
      scroll={false}
      strip={
        <ActionStrip
          note={issues[0]?.note ?? (edit.changed ? "Not saved yet" : "Nothing changed yet")}
          noteIcon={icons.record}
        >
          <Button
            kind="primary"
            label="Save"
            icon={icons.check}
            busy={busy || saved}
            busyLabel="Saving…"
            testID="meeting-save"
            onPress={() => {
              if (edit.changed) void save();
              else if (router.canGoBack()) router.back();
            }}
          />
        </ActionStrip>
      }
    >
      <ScrollView
        ref={scroll}
        style={styles.fill}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        testID="edit-meeting"
      >
        <View ref={content} collapsable={false} style={styles.all}>
          {problem ? (
            <Notice
              kind="red"
              text={
                problem.refresh
                  ? "Somebody changed this meeting. Load it again, then make your change again."
                  : problemWords(problem)
              }
              action={problem.refresh ? { label: "Load again", onPress: () => void edit.load() } : undefined}
            />
          ) : null}
          {edit.scope ? <Notice icon={icons.repeat} text="The change is for the next dates." /> : null}
          <MeetingFields
            form={form}
            set={edit.set}
            errors={errors}
            onPlace={onPlace}
            now={now}
            phoneZone={phoneZone}
            companyZone={work?.company.timezone || phoneZone}
            people={
              <View style={styles.people}>
                {roster.error ? (
                  <Notice
                    kind="red"
                    text="The people of the chat did not load."
                    action={{ label: "Try again", onPress: roster.retry }}
                  />
                ) : roster.loading ? (
                  <Loading label="Loading the people" />
                ) : (
                  <PersonPicker
                    label="People"
                    multiple
                    people={people}
                    value={form.inviteeIds}
                    onChange={(inviteeIds) => edit.set({ inviteeIds })}
                    placeholder="Add people"
                    icon={icons.invite}
                    help="Only people of the meeting chat can be invited."
                    error={errors.people}
                  />
                )}
                {capacity && form.inviteeIds.length + 1 > capacity ? <Notice text={seatWords(capacity)} /> : null}
              </View>
            }
          >
            {/* An older server does not say it, and could not save it */}
            {meeting.takeMinutes === undefined ? null : (
              <TakeMinutes value={form.takeMinutes ?? true} onChange={(takeMinutes) => edit.set({ takeMinutes })} />
            )}
          </MeetingFields>
        </View>
      </ScrollView>
      {question}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1 },
  all: { paddingTop: space.lg, paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.xl },
  people: { gap: space.md },
});
