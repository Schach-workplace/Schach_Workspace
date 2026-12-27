// No drawing: follows ChatDetails
// M9-T16.2 (WebinarRoom, G-MEET-C32): the webinar of a channel: sign up, ask, and for the hosts plan, close and cancel.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { webinarRegistration } from "../../../../../shared/communication/stage";
import { companyDate } from "../../../workDates";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { DateChoice } from "../../../ui/DateChoice";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Meta } from "../../../ui/Meta";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { border, color, space, text } from "../../../ui/theme";
import { TimeField } from "../../../ui/TimeField";
import { notAvailableText } from "../../shell/accessRule";
import { PageFrame } from "../../shell/PageFrame";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { zoneName } from "../../tasks/timeZones";
import { momentWords } from "../meetingTimes";
import { deviceTimeZone } from "../useMeetingCalendar";
import { MAX_TITLE, planProblem, useWebinar, type WebinarPlan } from "./useWebinar";
import { WebinarHost } from "./WebinarHost";
import { WebinarQuestions } from "./WebinarQuestions";
import { useMeetingNames } from "../useCompanyPeople";

const NO_PLAN: WebinarPlan = { title: "", day: "", time: "10:00" };

export type WebinarScreenProps = { conversationId: string };

export function WebinarScreen({ conversationId }: WebinarScreenProps) {
  const { company } = useWorkspace();
  return <WebinarPage key={`${company} ${conversationId}`} conversationId={conversationId} />;
}

function WebinarPage({ conversationId }: WebinarScreenProps) {
  const { company, foreground, session, work } = useWorkspace();
  const say = useMessage();
  const zone = deviceTimeZone(work?.company.timezone ?? "UTC");
  const state = useWebinar({ company, conversation: conversationId, active: foreground });
  const { webinar, open, working, status } = state;
  const [plan, setPlan] = useState(NO_PLAN);
  const [tried, setTried] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useUnsavedForm(!!state.body.trim() || !!state.note.trim() || !!plan.title.trim());

  const me = session?.user.id;
  const nameOf = useMeetingNames();
  const wordFor = (id: string) =>
    id === me ? "You" : (nameOf(id) ?? "Somebody");
  const place = state.state ? webinarRegistration(state.state) : null;
  const canPlan = state.canManage && !open;
  const wrong = planProblem(plan, zone, now);
  const problemOf = (at: string) => (tried && wrong?.at === at ? wrong.text : undefined);
  const change = (patch: Partial<WebinarPlan>) => setPlan({ ...plan, ...patch });
  const starts = Date.parse(webinar?.startsAt ?? "");

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: "/chat/[id]", params: { id: conversationId, company } });
  };
  async function signUp() {
    if (await state.register()) say({ kind: "done", title: "You are signed up" });
  }
  async function leave() {
    if (!(await state.leave())) return;
    setLeaving(false);
    say({ kind: "done", title: "Your place is cancelled" });
  }
  async function schedule() {
    const at = new Date().getTime();
    setNow(at);
    setTried(true);
    const stops = planProblem(plan, zone, at);
    if (stops) {
      say({ kind: "missing", title: stops.text.replace(/\.$/, "") });
      return;
    }
    if (!(await state.plan(plan, zone))) return;
    setPlan(NO_PLAN);
    setTried(false);
    say({ kind: "done", title: "Webinar planned", detail: "People in this chat can sign up now." });
  }

  return (
    <PageFrame
      page="/meeting/webinar"
      id={conversationId}
      title="Webinar"
      offlineTitle="The webinar needs internet"
      onBack={close}
      strip={
        status !== "ready" ? undefined : place?.action === "register" ? (
          <ActionStrip>
            <Button
              kind="primary"
              label="Sign up"
              icon={icons.check}
              busy={working === "register"}
              busyLabel="Signing up…"
              testID="webinar-sign-up"
              onPress={() => void signUp()}
            />
          </ActionStrip>
        ) : canPlan ? (
          <ActionStrip note={tried ? wrong?.text : undefined} noteIcon={icons.missing}>
            <Button
              kind="primary"
              label="Plan webinar"
              icon={icons.check}
              busy={working === "plan"}
              busyLabel="Planning…"
              testID="webinar-plan"
              onPress={() => void schedule()}
            />
          </ActionStrip>
        ) : undefined
      }
    >
      {status === "loading" ? (
        <Loading label="Loading the webinar" />
      ) : status === "failed" ? (
        <ScreenState
          icon={icons.failed}
          title="The webinar did not load"
          detail="Check your connection, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: () => void state.load() }}
        />
      ) : status === "refused" ? (
        <ScreenState icon={icons.lock} title="No webinar for you here" detail={notAvailableText} />
      ) : !webinar && !canPlan ? (
        <ScreenState icon={icons.speaking} title="No webinar planned" detail="The hosts of this chat can plan one." />
      ) : (
        <>
          {state.problem && !leaving ? (
            <View style={styles.box}>
              <Notice kind="red" text={state.problem} />
            </View>
          ) : null}
          {webinar ? (
            <>
              <View style={styles.head}>
                <Text accessibilityRole="header" style={styles.title}>
                  {webinar.title}
                </Text>
                {Number.isFinite(starts) ? <Meta icon={icons.time}>{momentWords(starts, zone, now)}</Meta> : null}
                {webinar.description ? <Text style={styles.text}>{webinar.description}</Text> : null}
              </View>
              <View style={styles.box}>
                {!open ? (
                  <Notice text={webinar.state === "cancelled" ? "This webinar was cancelled." : "This webinar is over."} />
                ) : place?.action === "withdraw" ? (
                  <>
                    <Notice kind="green" text="You are signed up." />
                    <Button
                      label="Cancel my place"
                      icon={icons.close}
                      testID="webinar-leave"
                      style={styles.start}
                      onPress={() => {
                        state.clearProblem();
                        setLeaving(true);
                      }}
                    />
                  </>
                ) : place?.action === "register" ? (
                  <>
                    <Notice
                      text={
                        webinar.registrationRequired
                          ? "Sign up to join. Only the hosts see who signed up."
                          : "You can join without signing up. Only the hosts see who signed up."
                      }
                    />
                    <Field
                      label="Note for the hosts"
                      help="You can leave it empty."
                      maxLength={500}
                      multiline
                      value={state.note}
                      testID="webinar-note"
                      onChangeText={state.setNote}
                    />
                  </>
                ) : (
                  <Notice
                    text={state.state?.canRegister ? "All places are taken." : "You cannot sign up in this chat."}
                  />
                )}
              </View>
              <WebinarHost state={state} visible={foreground} nameOf={wordFor} />
              <WebinarQuestions state={state} nameOf={wordFor} />
            </>
          ) : null}
          {canPlan ? (
            <>
              <SectionTitle title="Plan a webinar" />
              <View style={styles.form}>
                <Field
                  label="Title"
                  required
                  maxLength={MAX_TITLE}
                  value={plan.title}
                  error={problemOf("title")}
                  testID="webinar-title"
                  onChangeText={(title) => change({ title })}
                />
                <DateChoice
                  label="Day"
                  required
                  sheetTitle="Pick the day"
                  timeZone={zone}
                  min={companyDate(new Date(now), zone)}
                  value={plan.day}
                  error={problemOf("day")}
                  onChange={(day) => change({ day })}
                />
                <TimeField
                  label="Time"
                  required
                  value={plan.time}
                  help={`Your time, ${zoneName(zone)}`}
                  error={problemOf("time")}
                  onChange={(time) => change({ time })}
                />
              </View>
            </>
          ) : null}
          <View style={styles.end} />
        </>
      )}
      <ConfirmSheet
        open={leaving && foreground}
        title="Cancel your place?"
        detail="Somebody else can take it. You can sign up again while there are places."
        confirmLabel="Cancel my place"
        confirmIcon={icons.close}
        danger
        busy={working === "leave"}
        busyLabel="Cancelling…"
        error={state.problem || undefined}
        onConfirm={() => void leave()}
        onClose={() => setLeaving(false)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  head: {
    padding: space.lg,
    gap: space.snug,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  title: { ...text.detailName, color: color.ink },
  text: { ...text.longText, color: color.ink },
  box: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  form: { paddingHorizontal: space.lg, gap: space.fields },
  start: { alignSelf: "flex-start" },
  end: { height: space.lg },
});
