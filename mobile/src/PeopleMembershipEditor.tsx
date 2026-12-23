import { capacityValid, membershipForSubmission } from "./peopleCapacity";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Text } from "./GluestackUI";
import { useWorkspace } from "./Workspace";
import { Action, Sheet } from "./ConnectUI";
import { businessAttemptGeneration } from "./businessAttempts";
import { client } from "./client";
import { useRamInput } from "./ramInput";
import { usePeopleRead, type PeopleContext, type PeoplePerson } from "./people";
import { PeopleField, PeopleMembershipFields, SessionEffect } from "./PeopleControls";
import PasswordInput from "./PasswordInput";
import { copy as copyStyle } from "./copy";
import { SectionHeading, StatusNotice, Surface } from "./MobileUI";
import { notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
const membershipOf = (person: PeoplePerson) => ({
  expectedVersion: person.membershipVersion,
  employeeId: person.employeeId ?? "",
  role: person.role,
  departmentId: person.departmentId,
  managerId: person.managerId,
  title: person.title,
  capacityHours: person.capacityHours,
});
export default function PeopleMembershipEditor({
  person,
  onClose,
}: {
  person: PeoplePerson;
  onClose: () => void;
}) {
  const w = useWorkspace();
  const context = usePeopleRead<PeopleContext>("/people/context");
  const [draft, setDraft, retire] = useRamInput(
    "$people-membership:" + person.id,
    "draft",
    () => membershipOf(person),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reactivate, setReactivate] = useState(false);
  const pending = useRef(false);
  const [expectedEmail, setExpectedEmail] = useState(person.email);
  const [email, setEmail] = useState(person.email);
  const [actorPassword, setActorPassword] = useState("");
  const mayCorrect = w.work?.me.role === "founder" && !!w.session && w.session.user.id !== person.id;
  const nextEmail = email.trim().toLowerCase();
  const emailChanged = mayCorrect && nextEmail !== expectedEmail.toLowerCase();
  const valid = context.ready && !!draft.expectedVersion && capacityValid(draft) &&
    (!emailChanged || (!!actorPassword && !!nextEmail));
  // The person can change on the server while the form is open. That is not typing.
  const [opened] = useState(person);
  const loaded = context.data?.people.find((p) => p.id === person.id);
  const sent = useUnsavedForm(
    emailChanged || reactivate ||
      ![opened, person, loaded].some((p) => p && JSON.stringify(membershipOf(p)) === JSON.stringify(draft)),
  );
  // The person itself comes from the lists of the app: it stays hidden until a good read
  const [refused, setRefused] = useState(false);
  if (context.denied && !refused) {
    setRefused(true);
    setEmail(expectedEmail);
    setActorPassword("");
    setReactivate(false);
    setError("");
  }
  if (context.ready && refused) setRefused(false);
  const dropTyped = useEffectEvent(() => {
    retire();
  });
  useEffect(() => {
    if (refused) dropTyped();
  }, [refused]);
  async function save() {
    if (!valid || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setActorPassword("");
    const generation = client.generation;
    const authority = businessAttemptGeneration();
    try {
      await client.request(
        "/companies/" + w.company + "/people/" + person.id,
        "PATCH",
        {
          ...membershipForSubmission(draft),
          ...(emailChanged ? { email: nextEmail, expectedEmail, actorPassword } : {}),
          ...(!person.active && reactivate ? { active: true } : {}),
        },
      );
      if (
        generation !== client.generation ||
        authority !== businessAttemptGeneration()
      )
        return;
      retire(draft);
      sent();
      onClose();
      await w.refresh();
    } catch (e) {
      if (
        generation === client.generation &&
        authority === businessAttemptGeneration()
      )
        setError((e as Error).message);
    } finally {
      pending.current = false;
      if (
        generation === client.generation &&
        authority === businessAttemptGeneration()
      )
        setBusy(false);
    }
  }
  if (refused)
    return (
      <Sheet keyboard title="Edit company access" onClose={onClose} busy={busy}>
        <StatusNotice tone="error" action={<Action title="Retry membership" onPress={context.retry} />}>{notAvailableText}</StatusNotice>
      </Sheet>
    );
  return (
    <Sheet keyboard title="Edit company access" onClose={onClose} busy={busy}>
      <Surface>
        <SectionHeading
          title={person.name}
          description={`Membership version ${draft.expectedVersion}`}
        />
      </Surface>
      <PeopleField label="Employee ID" value={draft.employeeId} disabled={!context.ready || busy}
        onChange={(employeeId) => setDraft({ ...draft, employeeId })} identifier />
      {mayCorrect && <>
        <PeopleField label="Employee email" value={email} disabled={!context.ready || busy} email
          onChange={(value) => { setEmail(value); setActorPassword(""); }} />
        {emailChanged && <>
          <Text style={copyStyle.text}>Changing the sign-in address from {expectedEmail} signs this employee out of all devices.</Text>
          <Text style={copyStyle.text}>Your current password</Text>
          <PasswordInput accessibilityLabel="Your current password" value={actorPassword}
            editable={!busy} onChangeText={setActorPassword} autoComplete="current-password" textContentType="password" />
        </>}
      </>}
      <PeopleMembershipFields
        value={draft}
        context={context.data}
        disabled={!context.ready || busy}
        authoredDisabled={busy}
        onChange={(fields) => setDraft({ ...draft, ...fields })}
      />
      {!person.active && (
        <>
          <Text style={copyStyle.text}>
            Rejoining starts fresh company access. Historical private
            conversations require an explicit new owner invitation.
          </Text>
          <Action
            title="Reactivate this company membership"
            selected={reactivate}
            disabled={!context.ready || busy}
            onPress={() => setReactivate(!reactivate)}
          />
        </>
      )}
      <SessionEffect
        effect={{
          reauthenticate:
            draft.role !== person.role ||
            draft.departmentId !== person.departmentId ||
            draft.managerId !== person.managerId ||
            reactivate || emailChanged,
          scope: "account_sessions",
          devicesMustReregister: true,
          callsMustRejoin: true,
          otherCompanyMembershipsPreserved: true,
        }}
      />
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      {!!context.error && <StatusNotice tone="error" action={<Action title="Retry membership" onPress={context.retry} />}>{context.error}</StatusNotice>}
      <Action
        title="Save reviewed company access"
        primary
        disabled={!valid || busy}
        onPress={() => void save()}
      />
      <Action
        title="Load current membership and version"
        disabled={!context.ready || busy}
        onPress={() => {
          const p = loaded;
          if (p) {
            setDraft(membershipOf(p));
            setActorPassword("");
            setEmail(p.email);
            setExpectedEmail(p.email);
            setReactivate(false);
            setError("");
          }
        }}
      />
    </Sheet>
  );
}
