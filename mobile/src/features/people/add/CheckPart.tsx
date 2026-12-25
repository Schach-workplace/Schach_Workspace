// M11-T13.2, step 4 (G-PEOPLE-05): what the server will do: the person, the access, the first tasks with their steps, what
// is still open, and the first password of a new account.
import type { ReactNode, Ref } from "react";
import { StyleSheet, Text, View, type TextInputInstance } from "react-native";
import type { OnboardingPreview, PeopleContext } from "../../../people";
import { passwordRequirement } from "../../../../../shared/auth/password";
import { Card } from "../../../ui/Card";
import { FactRow } from "../../../ui/FactRow";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { color, space, text } from "../../../ui/theme";
import { formatWorkDate } from "../../../workDates";
import { statusWordOf } from "../../tasks/taskDetailWords";
import { hoursText } from "../../tasks/timeRules";
import { roleName } from "./AccessFields";

export type CheckPartProps = {
  check: OnboardingPreview;
  context?: PeopleContext; // for the names
  projects: readonly { id: string; name: string }[];
  password: string;
  passwordError?: string;
  passwordRef?: Ref<TextInputInstance>;
  onPassword: (password: string) => void;
};

const words = (value: unknown) => (typeof value === "string" ? value : "");
const day = (value: unknown) => (words(value) ? formatWorkDate(words(value)) : "");
/** "Priority: High", "Status: ...", "Time needed: 2.5 hours", "Tags: ...". A usual status needs no words. */
function plan({ priority, status, estimatedHours, tags }: Record<string, unknown>): string[] {
  const level = words(priority);
  const names = Array.isArray(tags) ? tags.filter((tag) => typeof tag === "string" && tag) : [];
  return [
    level && `Priority: ${level.charAt(0).toUpperCase()}${level.slice(1)}`,
    words(status) && status !== "todo" ? `Status: ${statusWordOf(words(status))}` : "",
    typeof estimatedHours === "number" && estimatedHours > 0 ? `Time needed: ${hoursText(estimatedHours)}` : "",
    names.length ? `Tags: ${names.join(", ")}` : "",
  ];
}

export function CheckPart({
  check,
  context,
  projects,
  password,
  passwordError,
  passwordRef,
  onPassword,
}: CheckPartProps) {
  const access = check.membershipAfter;
  const nameOf = (id: unknown) =>
    id ? (context?.people.find((person) => person.id === id)?.name ?? "Somebody you cannot see") : "Nobody";
  const facts = [
    { icon: icons.person, label: "Name", value: check.person.name },
    { icon: icons.email, label: "Email", value: check.person.email },
    { icon: icons.security, label: "Role", value: roleName(access.role) },
    {
      icon: icons.place,
      label: "Department",
      value: context?.departments.find(({ id }) => id === access.departmentId)?.name,
    },
    { icon: icons.reviewer, label: "Reports to", value: access.managerId ? nameOf(access.managerId) : "" },
    { icon: icons.tag, label: "Job title", value: access.title },
    { icon: icons.time, label: "Hours a week", value: String(access.capacityHours) },
  ];
  return (
    <View style={styles.part}>
      {check.unresolved.map(({ field, message }) => (
        <Notice key={field + message} kind="red" text={message} />
      ))}
      <Card flush>
        {facts.map(({ icon, label, value }) =>
          value ? <FactRow key={label} check icon={icon} label={label} value={value} /> : null,
        )}
      </Card>
      {check.grants.length ? (
        <Group title="What they can do">
          {check.grants.map(({ area, summary }) => (
            <Text key={area} style={styles.line}>
              {summary}
            </Text>
          ))}
        </Group>
      ) : null}
      {check.taskPreviews.map(({ templateId, fields, checklist }, index) => (
        <Group key={`${templateId}:${index}`} title={words(fields.title) || "First task"}>
          {[
            words(fields.description),
            `Owner: ${nameOf(fields.ownerId)}`,
            `Reviewer: ${nameOf(fields.reviewerId)}`,
            fields.projectId
              ? `Project: ${projects.find(({ id }) => id === fields.projectId)?.name ?? "One that you cannot see"}`
              : "",
            day(fields.startDate) && `Starts ${day(fields.startDate)}`,
            `Deadline: ${day(fields.dueAt) || day(fields.dueDate) || "none"}`,
            ...plan(fields),
            fields.requiresApproval ? "The reviewer must accept the finished task." : "",
            Array.isArray(checklist) ? "" : "The steps could not be read. Check again.",
          ].map((line, at) =>
            line ? (
              <Text key={at} style={styles.line}>
                {line}
              </Text>
            ) : null,
          )}
          {checklist?.map((step, at) => (
            <Text key={`step:${at}`} style={styles.line}>
              {`${at + 1}. ${step}`}
            </Text>
          ))}
        </Group>
      ))}
      {check.accountMode === "new_account" ? (
        <Field
          ref={passwordRef}
          label="First password"
          required
          secureTextEntry
          autoComplete="new-password"
          value={password}
          onChangeText={onPassword}
          error={passwordError}
          help={`${passwordRequirement} Tell it to the person yourself. This phone does not keep it.`}
          testID="add-password"
        />
      ) : (
        <Notice text="This person has an account already. The name and the password stay as they are." />
      )}
      {check.accountMode !== "new_account" && check.sessionEffect?.reauthenticate ? (
        <Notice text="The person is signed out on every device and has to sign in again. Other companies stay as they are." />
      ) : null}
    </View>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <View style={styles.group}>
        <Text accessibilityRole="header" style={styles.heading}>
          {title}
        </Text>
        {children}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  part: { gap: space.lg },
  group: { gap: space.snug },
  heading: { ...text.rowTitle, color: color.ink },
  line: { ...text.longText, color: color.ink },
});
