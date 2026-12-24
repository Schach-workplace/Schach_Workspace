// No drawing: follows NewTask
// M11-T16.2: one person of an access review: who it is, and the decision about the access.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { PeopleContext, PeoplePerson, ReviewDecision } from "../../../people";
import { Card } from "../../../ui/Card";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { RadioRow } from "../../../ui/RadioRow";
import { border, color, space, text } from "../../../ui/theme";
import { TextButton } from "../../../ui/TextButton";
import { mayChangeAccess, mayEndAccess, rolesFor } from "../access/accessRules";
import { roleWords } from "../access/accessWords";
import { MembershipFields } from "../access/MembershipFields";
import { fieldsOf, REASON_MOST, type ReviewAction } from "./useAccessReview";

export type ReviewPersonCardProps = {
  person: PeoplePerson;
  me: { id: string; role: string };
  decision: ReviewDecision;
  open: boolean; // nobody decided yet
  lists: PeopleContext;
  editable: boolean;
  onChange: (change: Partial<ReviewDecision>) => void;
};

export function ReviewPersonCard({ person, me, decision, open, lists, editable, onChange }: ReviewPersonCardProps) {
  const [writing, setWriting] = useState(false);
  const { id, name, active } = person;
  const self = id === me.id;
  const department = lists.departments.find((one) => one.id === person.departmentId)?.name;
  const manager = lists.people.find((one) => one.id === person.managerId)?.name;
  const facts = [
    active ? "" : "Inactive",
    roleWords(person.role),
    department,
    manager && `reports to ${manager}`,
  ].filter(Boolean);

  const choices: { action: ReviewAction; label: string; detail: string }[] = [
    { action: "keep", label: "Keep", detail: active ? "Nothing changes" : "Stays without access" },
    ...(mayChangeAccess(me, person)
      ? [{ action: "change" as const, label: "Change", detail: "Another role, department, manager or hours" }]
      : []),
    ...(active && mayEndAccess(me, person)
      ? [{ action: "revoke_access" as const, label: "Stop access", detail: "When the review is finished. The work stays with the person" }]
      : []),
    ...(active && !self
      ? [{ action: "departure_required" as const, label: "Person leaves", detail: "Access stays until the work is handed over" }]
      : []),
  ];

  return (
    <Card strong flush testID="review-person">
      <View style={styles.part}>
        <Text accessibilityRole="header" style={styles.name}>
          {self ? `${name} (you)` : name}
        </Text>
        <Text style={styles.facts}>{facts.join(", ")}</Text>
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel={`Decision for ${name}`}>
        {choices.map(({ action, label, detail }) => (
          <RadioRow
            key={action}
            label={label}
            detail={detail}
            selected={!open && decision.action === action}
            onPress={() => {
              // The same choice again must not throw typed fields away
              if (editable && (open || decision.action !== action))
                onChange({ action, fields: action === "change" ? fieldsOf(person) : undefined });
            }}
          />
        ))}
      </View>
      <View style={[styles.part, styles.fields]}>
        {!open && decision.action === "change" ? (
          <MembershipFields
            person={id}
            value={{ ...fieldsOf(person), ...decision.fields }}
            onChange={(change) => onChange({ fields: { ...fieldsOf(person), ...decision.fields, ...change } })}
            roles={rolesFor(me, person, lists.roles)}
            people={lists.people}
            departments={lists.departments}
            editable={editable}
          />
        ) : null}
        {writing || decision.reason ? (
          <Field
            label={`Reason for ${name}`}
            multiline
            maxLength={REASON_MOST}
            value={decision.reason ?? ""}
            onChangeText={(reason) => onChange({ reason: reason || undefined })}
            editable={editable}
            testID="review-person-reason"
          />
        ) : (
          <TextButton
            label="Add a reason"
            spokenLabel={`Add a reason for ${name}`}
            icon={icons.add}
            onPress={() => setWriting(true)}
          />
        )}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  name: { ...text.rowTitle, color: color.ink },
  facts: { ...text.meta, color: color.sub },
  part: { padding: space.lg },
  fields: { gap: space.xl, borderTopWidth: border.line, borderTopColor: color.line },
});
