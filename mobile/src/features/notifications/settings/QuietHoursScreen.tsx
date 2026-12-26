// No drawing: follows NotifySettings
// M10-T05.2: when alerts wait, when work alerts come, and who is told when there is no answer.
import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { workspaceRoleLabels } from "../../../../../shared/workspaceNavigation";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Field, FieldFrame } from "../../../ui/Field";
import { FilterChip } from "../../../ui/FilterChip";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { OnOff } from "../../../ui/OnOff";
import { PersonPicker } from "../../../ui/PersonPicker";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { SelectField } from "../../../ui/SelectField";
import { border, color, space } from "../../../ui/theme";
import { TimeField } from "../../../ui/TimeField";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { NeedsInternet } from "../../shell/NeedsInternet";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { LONGEST_HOURS, quietProblem, useQuietHours, type QuietProblem } from "./useQuietHours";

// Another company, person or right: everything is read again
export function QuietHoursScreen() {
  const w = useWorkspace();
  return <QuietHoursPage key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`} />;
}

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const AFTER = [60, 240, 1440, 4320];
const OTHER = "other";

export function waitWords(minutes: number): string {
  const [count, unit] =
    minutes % 1440 === 0 ? [minutes / 1440, "day"] : minutes % 60 === 0 ? [minutes / 60, "hour"] : [minutes, "minute"];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

function QuietHoursPage() {
  const w = useWorkspace();
  const { strip } = useConnection();
  const offline = phoneOffline(strip);
  const say = useMessage();
  const page = useQuietHours(() => !offline);
  const { draft, set, dirty, behind, busy } = page;
  const [tried, setTried] = useState(false); // Save was pressed: now also show what is missing
  const [choosing, setChoosing] = useState(false);
  useUnsavedForm(dirty);
  const { question } = useLeaveQuestion(dirty, page.discard);

  const me = w.session?.user.id;
  const people = (w.work?.people ?? []).filter(({ id, active }) => active && id !== me);
  const companyName = w.session?.companies.find(({ id }) => id === w.company)?.name ?? "";
  const subtitle = companyName ? `Times of ${companyName} (${page.zone})` : page.zone;

  if (page.status !== "ready" || !draft)
    return (
      <Frame subtitle={subtitle}>
        {page.status !== "failed" ? (
          <Loading label="Loading your times" />
        ) : offline ? (
          <NeedsInternet title="Quiet hours need internet" onRetry={page.readAgain} />
        ) : (
          <ScreenState
            icon={icons.failed}
            title="Your times did not load"
            detail="Nothing was changed. Try again in a moment."
            action={{ label: "Try again", icon: icons.retry, onPress: page.readAgain }}
          />
        )}
      </Frame>
    );

  const problem = quietProblem(draft, people.map(({ id }) => id));
  const changed = dirty || behind;
  const errorAt = (place: QuietProblem["place"]) => (tried && problem?.place === place ? problem.detail : undefined);
  const note = problem?.note ?? (!changed ? "Nothing changed" : offline ? "Saving needs internet" : "Not saved yet");

  async function save() {
    if (problem) {
      setTried(true);
      say({ kind: "missing", title: problem.note, detail: problem.detail });
    } else if (!changed) say({ kind: "info", title: "Nothing changed" });
    else if (offline)
      say({ kind: "failed", title: "No internet", detail: "Your times stay here. Save them when you are online." });
    else if (await page.save()) setTried(false);
  }

  const waits = [...new Set([...AFTER, ...(draft.after ? [draft.after] : [])])].sort((a, b) => a - b);

  return (
    <Frame
      subtitle={subtitle}
      strip={
        <ActionStrip aboveTabs note={busy ? "Saving your times" : note} noteIcon={problem ? icons.record : undefined}>
          <Button
            kind="primary"
            label="Save"
            icon={icons.check}
            busy={busy}
            busyLabel="Saving…"
            onPress={() => void save()}
            testID="quiet-save"
          />
        </ActionStrip>
      }
    >
      {behind && !busy ? (
        <View style={styles.notice}>
          <Notice text="This phone and your work alerts have different quiet times. Save, and both use the time below." />
        </View>
      ) : null}
      {page.noPhone ? (
        <View style={styles.notice}>
          <Notice text="The times count for your work alerts. For messages and calls, set them in the app on your phone." />
        </View>
      ) : null}

      <SectionTitle title="Quiet every night" />
      <View style={styles.rows}>
        <OnOff
          icon={icons.time}
          label="Quiet hours"
          detail="Alerts wait until the morning. Calls do not ring."
          value={draft.quiet}
          onChange={(quiet) => set({ quiet })}
        />
      </View>
      {draft.quiet ? (
        <View style={styles.fields}>
          <TimeField label="From" required value={draft.quietStart} onChange={(quietStart) => set({ quietStart })} />
          <TimeField
            label="To"
            required
            value={draft.quietEnd}
            onChange={(quietEnd) => set({ quietEnd })}
            error={errorAt("quiet")}
          />
        </View>
      ) : null}

      <SectionTitle title="Working days" />
      <View style={styles.rows}>
        <OnOff
          icon={icons.tasks}
          label="Work alerts only in working time"
          detail="Messages and calls still come."
          value={draft.working}
          onChange={(working) => set({ working })}
        />
      </View>
      {draft.working ? (
        <View style={styles.fields}>
          <FieldFrame label="Days" required loose error={errorAt("days")}>
            <View style={styles.days}>
              {DAYS.map((label, index) => {
                const day = index + 1;
                const on = draft.days.includes(day);
                return (
                  <FilterChip
                    key={label}
                    label={label}
                    on={on}
                    onPress={() =>
                      set({
                        days: on ? draft.days.filter((one) => one !== day) : [...draft.days, day].sort((a, b) => a - b),
                      })
                    }
                  />
                );
              })}
            </View>
          </FieldFrame>
          <TimeField
            label="Work starts"
            required
            value={draft.workingStart}
            onChange={(workingStart) => set({ workingStart })}
          />
          <TimeField
            label="Work ends"
            required
            value={draft.workingEnd}
            onChange={(workingEnd) => set({ workingEnd })}
            error={errorAt("working")}
          />
        </View>
      ) : null}

      <SectionTitle title="If I do not answer" />
      <View style={styles.rows}>
        <OnOff
          icon={icons.people}
          label="Tell someone else"
          detail="For work that waits for you. Not for goals."
          value={draft.escalate}
          onChange={(escalate) => set({ escalate })}
        />
      </View>
      {draft.escalate ? (
        <View style={styles.fields}>
          <SelectField
            label="After"
            required
            icon={icons.effort}
            value={draft.hours !== null ? "Another number of hours" : draft.after ? waitWords(draft.after) : undefined}
            placeholder="Choose a time"
            error={draft.hours === null ? errorAt("after") : undefined}
            onPress={() => setChoosing(true)}
          />
          {draft.hours !== null ? (
            <Field
              label="Hours"
              required
              keyboardType="number-pad"
              maxLength={4}
              value={draft.hours}
              onChangeText={(hours) => set({ hours: hours.replace(/\D/g, "") })}
              help={`From 1 to ${LONGEST_HOURS}, that is 90 days.`}
              error={errorAt("after")}
              testID="quiet-hours-count"
            />
          ) : null}
          <PersonPicker
            label="Who"
            required
            people={people.map(({ id, name, role }) => ({ id, name, detail: workspaceRoleLabels[role] ?? role }))}
            value={draft.who ? [draft.who] : []}
            onChange={([who = ""]) => set({ who })}
            error={errorAt("who")}
          />
        </View>
      ) : null}
      <TaskChoiceSheet
        open={choosing}
        title="Tell someone else after"
        choices={[
          ...waits.map((minutes) => ({ id: String(minutes), label: waitWords(minutes) })),
          { id: OTHER, label: "Another number of hours" },
        ]}
        value={draft.hours !== null ? [OTHER] : draft.after ? [String(draft.after)] : []}
        onChange={([id]) => set(id === OTHER ? { hours: draft.hours ?? "" } : { after: Number(id), hours: null })}
        onClose={() => setChoosing(false)}
      />
      {question}
    </Frame>
  );
}

function Frame({ subtitle, strip, children }: { subtitle: string; strip?: ReactNode; children: ReactNode }) {
  return (
    <PageFrame
      page="/quiet-hours"
      title="Quiet hours"
      subtitle={subtitle}
      offlineTitle="Quiet hours need internet"
      strip={strip}
      testID="quiet-hours"
      contentStyle={styles.page}
    >
      {children}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: space.block },
  notice: { paddingTop: space.lg, paddingHorizontal: space.lg },
  rows: { borderTopWidth: border.line, borderTopColor: color.line },
  fields: { padding: space.lg, gap: space.fields },
  days: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
