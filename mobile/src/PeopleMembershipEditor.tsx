// The logic is in features/people/access/usePersonAccess.ts, for this view and for the new page.
import { Text } from "./GluestackUI";
import { Action, Sheet } from "./ConnectUI";
import type { PeoplePerson } from "./people";
import { PeopleField, PeopleMembershipFields, SessionEffect } from "./PeopleControls";
import PasswordInput from "./PasswordInput";
import { copy as copyStyle } from "./copy";
import { SectionHeading, StatusNotice, Surface } from "./MobileUI";
import { notAvailableText } from "./features/shell/accessRule";
import { usePersonAccess } from "./features/people/access/usePersonAccess";
export default function PeopleMembershipEditor({
  person,
  onClose,
}: {
  person: PeoplePerson;
  onClose: () => void;
}) {
  const { context, refused, draft, set, mayCorrect, email, setEmail, expectedEmail, emailChanged, actorPassword,
    setActorPassword, reactivate, setReactivate, signsOut, valid, busy, failure, save, loadAgain } =
    usePersonAccess(person);
  const error = failure ? (failure as Error).message : "";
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
        onChange={(employeeId) => set({ employeeId })} identifier />
      {mayCorrect && <>
        <PeopleField label="Employee email" value={email} disabled={!context.ready || busy} email
          onChange={setEmail} />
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
        onChange={set}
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
          reauthenticate: signsOut,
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
        onPress={() => void save(onClose)}
      />
      <Action
        title="Load current membership and version"
        disabled={!context.ready || busy}
        onPress={loadAgain}
      />
    </Sheet>
  );
}
