// M11-T25.2: one request between two teams. A tap opens its facts, the buttons are for the people who may use them.
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { FactRow, type FactRowProps } from "../../ui/FactRow";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Notice } from "../../ui/Notice";
import { statusLook, type StatusName } from "../../ui/StatusBox";
import { StatusWord } from "../../ui/StatusWord";
import { border, color, size, space, stroke, text } from "../../ui/theme";
import { companyDate } from "../../workDates";
import { instantDay, shortDay, statusWordOf } from "../tasks/taskDetailWords";
import { mayAnswer, type WorkRequest } from "./useWorkRequests";

const STATUS: Record<WorkRequest["state"], StatusName> = {
  open: "waiting",
  scheduled: "planned",
  declined: "declined",
  cancelled: "withdrawn",
};

/** "Phoenix Tower asks Manufacturing". Without a project the team asks, without a team the person. */
export const whoAsks = (request: WorkRequest) =>
  `${request.projectName || request.fromDepartmentName || request.requestedByName} asks ${request.departmentName}`;

export type RequestAction = "accept" | "decline" | "withdraw";
export type RequestRowProps = {
  request: WorkRequest;
  own: boolean; // in "From us": the person asked for it
  open: boolean;
  first?: boolean; // the first row of the list has a line above it
  zone: string;
  now: Date;
  onToggle: (id: string) => void;
  onAction: (action: RequestAction, request: WorkRequest) => void;
  onOpenTask: (id: string) => void;
};

export function RequestRow({ request, own, open, first, zone, now, onToggle, onAction, onOpenTask }: RequestRowProps) {
  const { title, taskId } = request;
  const status = STATUS[request.state];
  const answers = !own && mayAnswer(request);
  const withdraws = own && request.state === "open";
  const asks = whoAsks(request);
  const from = own ? "" : `From ${request.requestedByName}`;
  const Arrow = open ? icons.collapse : icons.expand;

  const today = companyDate(now, zone);
  const planned = request.state === "scheduled";
  const facts: (FactRowProps | false)[] = [
    !!request.details && { icon: icons.description, label: "Details", value: request.details },
    !!request.createdAt && { icon: icons.time, label: "Asked on", value: instantDay(request.createdAt, zone, now) },
    { icon: icons.date, label: "Needed by", value: request.neededBy ? shortDay(request.neededBy, today) : "No date" },
    planned && { icon: icons.person, label: "Who", value: request.assigneeName || "Not known" },
    planned && { icon: icons.startDate, label: "Start", value: shortDay(request.committedStart, today) },
    planned && { icon: icons.dateSet, label: "Ready by", value: shortDay(request.committedDue, today) },
    planned && !!request.taskStatus && { icon: icons.tasks, label: "Task", value: statusWordOf(request.taskStatus) },
    planned && !!request.commitNote && { icon: icons.message, label: "Note", value: request.commitNote },
    request.state === "declined" && { icon: icons.message, label: "Reason", value: request.declineReason },
  ];

  return (
    <View>
      <ListRow
        look="roomy"
        testID="request-row"
        title={title}
        first={first}
        lead={<IconBox icon={icons.requests} of="blue" box={size.fileBox} />}
        second={
          <View style={styles.words}>
            <Text style={styles.line}>{asks}</Text>
            {from ? <Text style={styles.line}>{from}</Text> : null}
            {answers ? null : <StatusWord of={status} withIcon />}
          </View>
        }
        trail={<Arrow size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />}
        spokenLabel={[title, asks, from, answers ? "" : statusLook[status].label, open ? "Hide details" : "Show details"]
          .filter(Boolean)
          .join(", ")}
        onPress={() => onToggle(request.id)}
      />
      {open ? (
        <View testID="request-facts" style={styles.under}>
          {facts.map((fact) => (fact ? <FactRow key={fact.label} {...fact} /> : null))}
          {planned && request.laterThanNeeded ? (
            <View style={styles.notice}>
              <Notice kind="red" icon={icons.late} text="Later than needed" />
            </View>
          ) : null}
          {planned && taskId ? (
            <View style={[styles.buttons, styles.afterFacts]}>
              <Button
                label="Open task"
                icon={icons.tasks}
                spokenLabel={`Open task, ${title}`}
                testID="request-open-task"
                onPress={() => onOpenTask(taskId)}
              />
            </View>
          ) : null}
        </View>
      ) : null}
      {answers || withdraws ? (
        <View style={[styles.under, styles.buttons, open && styles.afterFacts]}>
          {answers ? (
            <>
              <Button
                tight
                label="Decline"
                icon={icons.close}
                spokenLabel={`Decline, ${title}`}
                testID="request-decline"
                onPress={() => onAction("decline", request)}
              />
              <Button
                kind="dark"
                tight
                label="Accept"
                icon={icons.check}
                spokenLabel={`Accept, ${title}`}
                testID="request-accept"
                onPress={() => onAction("accept", request)}
              />
            </>
          ) : (
            <Button
              label="Withdraw"
              icon={icons.undo}
              spokenLabel={`Withdraw, ${title}`}
              testID="request-withdraw"
              onPress={() => onAction("withdraw", request)}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  words: { width: "100%", gap: space.xxs },
  line: { ...text.note, color: color.sub },
  // Covers the line of the part above, so that one request is one white block
  under: {
    marginTop: -border.line,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  notice: { paddingHorizontal: space.lg, paddingBottom: space.md },
  buttons: {
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: space.near,
  },
  afterFacts: { paddingTop: space.md },
});
