// No drawing: follows LogTime
// M11-T25.3: "Set a timeline", the sheet after Accept (D-REQ-01). It has good start values, so that one look is enough.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { DateChoice } from "../../ui/DateChoice";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { OnOff } from "../../ui/OnOff";
import { RadioRow } from "../../ui/RadioRow";
import { SectionTitle } from "../../ui/SectionTitle";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { companyDate } from "../../workDates";
import { firstName } from "../home/homeParts";
import { keptForms } from "../shell/keepForm";
import { shortDay } from "../tasks/taskDetailWords";
import { hoursText } from "../tasks/timeRules";
import { whoAsks } from "./RequestRow";
import { choosePerson, firstTimeline, isLate, timelineProblems, type Timeline, type TimelineProblem } from "./requestTimeline";
import type { RequestPerson, WorkRequest } from "./useWorkRequests";

/** The name of the changed timeline in the list of unsaved forms. */
export const timelineForm = (company: string, id: string) => `requests/timeline:${company}:${id}`;

/** "2 open tasks, 12 hours left, next due 25 Dec, last due 20 Jan, 1 late" */
export function workOf({ openTasks, remainingHours, nextDue, lastDue, overdue }: RequestPerson, today: string): string {
  if (!openTasks) return "No open tasks";
  return [
    `${openTasks} open ${openTasks === 1 ? "task" : "tasks"}`,
    `${hoursText(Math.round(remainingHours * 10) / 10)} left`,
    nextDue && `next due ${shortDay(nextDue, today)}`,
    // Until then this person has work already
    lastDue && lastDue !== nextDue && `last due ${shortDay(lastDue, today)}`,
    overdue > 0 && `${overdue} late`,
  ]
    .filter(Boolean)
    .join(", ");
}

export type RequestTimelineSheetProps = {
  open: boolean;
  request: WorkRequest;
  people: readonly RequestPerson[]; // of the team that is asked
  form: string; // timelineForm()
  zone: string;
  now: Date;
  busy: boolean;
  error: string; // what the server said
  onAccept: (timeline: Timeline) => void;
  onClose: () => void;
};

// Give it the ID of the request as its key: another request starts with its own values.
export function RequestTimelineSheet({
  open, request, people, form, zone, now, busy, error, onAccept, onClose,
}: RequestTimelineSheetProps) {
  const say = useMessage();
  const today = companyDate(now, zone);
  const { neededBy } = request;
  const [typed, setTyped] = useState<Timeline>(
    () => keptForms.read<Timeline>(form) ?? firstTimeline(people, neededBy, today),
  );
  const [tried, setTried] = useState(false);
  // Somebody who left the team since then cannot do it
  const timeline = people.some(({ id }) => id === typed.personId) ? typed : { ...typed, personId: "" };
  const problems = timelineProblems(timeline, neededBy);
  const late = isLate(timeline.due, neededBy);
  const errorOf = (field: TimelineProblem["field"]) =>
    // The reason and the person are missing only after a try. A wrong date or number shows at once
    tried || (field !== "reason" && field !== "personId") ? problems.find((one) => one.field === field)?.text : undefined;
  const noPerson = errorOf("personId");

  function change(next: Timeline) {
    if (busy) return;
    keptForms.keep(form, next);
    setTyped(next);
  }
  const set = (part: Partial<Timeline>) => change({ ...timeline, ...part });

  function accept() {
    if (!problems.length) return onAccept(timeline);
    setTried(true);
    say({ kind: "missing", title: "The timeline is not complete", detail: problems[0].text });
  }

  return (
    <Sheet
      open={open}
      title="Set a timeline"
      onClose={onClose}
      busy={busy}
      error={error || undefined}
      actions={
        people.length ? (
          <Button
            label="Accept and make task"
            kind="primary"
            icon={icons.check}
            busy={busy}
            busyLabel="Accepting…"
            testID="timeline-accept"
            onPress={accept}
          />
        ) : undefined
      }
    >
      <View style={styles.about}>
        <Text style={styles.name}>{request.title}</Text>
        <Text style={styles.quiet}>{whoAsks(request)}</Text>
        <Text style={styles.quiet}>{neededBy ? `Needed by ${shortDay(neededBy, today)}` : "No date is needed"}</Text>
      </View>
      {people.length ? (
        <View testID="timeline-form">
          <SectionTitle title="Who does it" />
          <View accessibilityRole="radiogroup" accessibilityLabel="Who does it">
            {people.map((person) => (
              <RadioRow
                key={person.id}
                label={person.name}
                detail={workOf(person, today)}
                selected={person.id === timeline.personId}
                onPress={() => change(choosePerson(timeline, person, today))}
              />
            ))}
          </View>
          <View style={styles.fields}>
            {noPerson ? <Notice kind="red" text={noPerson} /> : null}
            <DateChoice
              label="Start"
              required
              sheetTitle="Pick the start"
              value={timeline.start}
              timeZone={zone}
              error={errorOf("start")}
              onChange={(start) => set({ start })}
            />
            <DateChoice
              label="Ready by"
              required
              sheetTitle="Pick the day when it is ready"
              value={timeline.due}
              min={timeline.start}
              timeZone={zone}
              error={errorOf("due")}
              onChange={(due) => set({ due })}
            />
            <Field
              label="Hours of work"
              value={timeline.hours}
              onChangeText={(hours) => set({ hours })}
              error={errorOf("hours")}
              editable={!busy}
              keyboardType="decimal-pad"
              testID="timeline-hours"
            />
            {late ? (
              <Notice kind="red" icon={icons.late} text={`Later than needed. ${firstName(request.requestedByName) || "The person who asked"} reads your reason.`} />
            ) : null}
            <Field
              label={late ? "Why is it later?" : "Note"}
              required={late}
              help={late ? undefined : "The person who asked can read it."}
              multiline
              maxLength={1000}
              value={timeline.reason}
              onChangeText={(reason) => set({ reason })}
              error={errorOf("reason")}
              editable={!busy}
              testID="timeline-reason"
            />
          </View>
          <OnOff
            label="The person who asked checks the finished work"
            value={timeline.requesterChecks}
            onChange={(requesterChecks) => set({ requesterChecks })}
          />
        </View>
      ) : (
        <View style={styles.fields}>
          <Notice text={`Nobody works in ${request.departmentName} yet, so nobody can do it. Ask an admin to add people, or decline the request.`} />
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  about: { paddingTop: space.xs, paddingHorizontal: space.lg, gap: space.xxs },
  name: { ...text.workTitle, color: color.ink },
  quiet: { ...text.note, color: color.sub },
  fields: { paddingHorizontal: space.lg, paddingVertical: space.lg, gap: space.fields },
});
