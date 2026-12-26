// No drawing: follows NewTask
// M11-T11.2 and .3: change what a person is and may do in the company. The server decides; the page shows what changes
// and asks once more when the person is signed out by it.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { PeoplePerson } from "../../../people";
import { capacityValid } from "../../../peopleCapacity";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { OnOff } from "../../../ui/OnOff";
import { ScreenState } from "../../../ui/ScreenState";
import { color, space, text } from "../../../ui/theme";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { notAvailableText } from "../../shell/accessRule";
import { notSentMessage } from "../../shell/keepForm";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { CHANGED_MEANWHILE, mayChangeAccess, mayEndAccess, refusalText, rolesFor } from "./accessRules";
import { changeLines, type ChangeLine } from "./accessWords";
import { ChangeList } from "./ChangeList";
import { MembershipFields } from "./MembershipFields";
import { usePasswordLink, usePersonAccess } from "./usePersonAccess";

const PAGE = "/people/access/[id]";
const TITLE = "Change access";
const OFFLINE = "This form needs internet";

export type PersonAccessScreenProps = { id: string };

type Who = { id: string; role: string };

export function PersonAccessScreen({ id }: PersonAccessScreenProps) {
  const { work } = useWorkspace();
  const person = work?.people.find((one) => one.id === id);
  // While the access is checked again the form stays, with everything that was typed
  const [known, setKnown] = useState<{ person: PeoplePerson; me: Who } | null>(null);
  if (work && !mayChangeAccess(work.me, person)) {
    if (known) setKnown(null);
  } else if (work && person && (known?.person !== person || known.me !== work.me)) setKnown({ person, me: work.me });

  if (known) return <AccessForm person={known.person} me={known.me} />;
  return (
    <PageFrame page={PAGE} id={id} title={TITLE} offlineTitle={OFFLINE}>
      {work ? (
        <ScreenState
          icon={icons.lock}
          title="You cannot change this access"
          detail="Only a company leader can, and not for a person with a higher role."
        />
      ) : (
        <Loading label="Loading the person" />
      )}
    </PageFrame>
  );
}

function AccessForm({ person, me }: { person: PeoplePerson; me: Who }) {
  const { company } = useWorkspace();
  const { strip: connection } = useConnection();
  const say = useMessage();
  const form = usePersonAccess(person);
  const { context, draft, busy, failure, before, emailChanged, signsOut } = form;
  const { freePage, question } = useLeaveQuestion(form.typed && !busy, form.discard);
  const [tried, setTried] = useState(false); // Save was pressed: now also show what is missing
  const [asking, setAsking] = useState(false);
  const { name } = person;
  const self = me.id === person.id;
  const { people = [], departments = [], roles = [] } = context.shown ?? {};
  const code = (failure as { code?: string } | null)?.code;

  const changes: ChangeLine[] = [
    ...changeLines(before, draft, { people, departments }),
    ...(form.reactivate ? [{ label: "Can use this company", from: "No", to: "Yes" }] : []),
    ...(emailChanged ? [{ label: "Sign-in email", from: form.expectedEmail, to: form.email.trim().toLowerCase() }] : []),
  ];
  const emailMissing = emailChanged && !form.email.trim();
  const missing = !capacityValid(draft)
    ? "Hours a week are not right"
    : emailMissing
      ? "The new email is missing"
      : emailChanged && !form.actorPassword
        ? "Your password is missing"
        : "";

  if (form.refused)
    return (
      <PageFrame page={PAGE} id={person.id} title={TITLE} offlineTitle={OFFLINE}>
        <ScreenState
          icon={icons.lock}
          title={notAvailableText}
          detail="Your access may have changed. What you typed was not sent."
          action={{ label: "Try again", icon: icons.retry, onPress: context.retry }}
        />
      </PageFrame>
    );

  function submit() {
    setAsking(false);
    void form.save(() => {
      say({ kind: "done", title: signsOut ? "Access changed" : "Person saved", detail: name });
      freePage();
      if (router.canGoBack()) router.back();
      else router.replace({ pathname: "/people/[id]", params: { id: person.id, company } });
    });
  }

  function save() {
    if (busy) return;
    if (!changes.length) {
      say({ kind: "info", title: "Nothing changed yet" });
      return;
    }
    if (missing) {
      setTried(true);
      say({ kind: "missing", title: missing });
      return;
    }
    if (phoneOffline(connection)) {
      say({ kind: "failed", title: "No internet", detail: "Your text stays here. Try again when you are online." });
      return;
    }
    if (!form.valid) {
      say({ kind: "info", title: "We are checking your access", detail: "Your text stays here. Try again in a moment." });
      return;
    }
    if (signsOut) setAsking(true);
    else submit();
  }

  return (
    <PageFrame
      page={PAGE}
      id={person.id}
      title={TITLE}
      subtitle={name}
      offlineTitle={OFFLINE}
      testID="access-page"
      strip={
        <>
          {failure && code !== "invalid_password" ? (
            <View style={styles.answer}>
              <Notice
                kind="red"
                text={refusalText(failure)}
                action={
                  code === CHANGED_MEANWHILE || code === "email_changed" || !(failure as { status?: number }).status
                    ? { label: "Load again", onPress: form.readAgain }
                    : undefined
                }
              />
            </View>
          ) : null}
          <ActionStrip
            note={
              busy
                ? "Saving the change"
                : missing || (!changes.length ? "Nothing changed yet" : signsOut ? "Signs the person out" : "Ready to save")
            }
            noteIcon={icons.record}
          >
            <Button
              label="Save"
              kind="primary"
              icon={icons.check}
              busy={busy}
              busyLabel="Saving…"
              testID="access-save"
              onPress={save}
            />
          </ActionStrip>
        </>
      }
    >
      <View style={styles.form}>
        {context.error && !context.denied ? (
          <Notice
            kind="red"
            text="We could not check the people of the company. Nothing can be saved before that."
            action={{ label: "Try again", onPress: context.retry }}
          />
        ) : null}
        {form.reloading ? <Notice text="Loading the person again…" /> : null}
        {person.active ? null : mayEndAccess(me, person) ? (
          <OnOff
            label="Can use this company"
            detail={
              form.reactivate
                ? "On after you save. The person signs in again. Old private chats need a new invitation."
                : "This person is inactive now."
            }
            value={form.reactivate}
            onChange={form.setReactivate}
          />
        ) : (
          <Notice text="This person is inactive. Only a leader with a higher role can bring the person back." />
        )}
        {context.shown ? (
          <MembershipFields
            person={person.id}
            value={draft}
            onChange={form.set}
            roles={rolesFor(me, person, roles)}
            people={people}
            departments={departments}
            editable={!busy}
          />
        ) : (
          <Loading label="Loading the roles and the departments" />
        )}
        <Field
          label="Employee ID"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={64}
          value={draft.employeeId}
          onChangeText={(employeeId) => form.set({ employeeId })}
          editable={!busy}
          testID="access-employee-id"
        />

        {form.mayCorrect ? (
          <View style={styles.part}>
            <Text accessibilityRole="header" style={styles.heading}>
              Sign-in email
            </Text>
            <Field
              label="New email"
              help={`Now: ${form.expectedEmail}`}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              value={form.email}
              onChangeText={form.setEmail}
              editable={!busy}
              error={tried && emailMissing ? "Write the new email." : undefined}
              testID="access-email"
            />
            {emailChanged ? (
              <Field
                label="Your password"
                required
                help="So that nobody else can change it with your phone."
                secureTextEntry
                autoComplete="current-password"
                textContentType="password"
                value={form.actorPassword}
                onChangeText={form.setActorPassword}
                editable={!busy}
                error={
                  form.actorPassword
                    ? undefined
                    : code === "invalid_password"
                      ? "This password is wrong. Write it again."
                      : tried
                        ? "Write your own password."
                        : undefined
                }
                testID="access-password"
              />
            ) : null}
          </View>
        ) : null}

        {changes.length ? (
          <View style={styles.part}>
            <Text accessibilityRole="header" style={styles.heading}>
              {`What changes for ${name}`}
            </Text>
            <ChangeList changes={changes} />
          </View>
        ) : null}

        {person.active && !self ? <PasswordLink key={person.email} person={person} /> : null}
      </View>

      <ConfirmSheet
        open={asking}
        title={self ? "Change your own access?" : `Change access of ${name}?`}
        detail={
          self
            ? "You are signed out on all your devices, and running calls end. Your other companies do not change."
            : `${name} is signed out on all devices, and running calls end. Other companies do not change.`
        }
        confirmLabel="Save access"
        confirmIcon={icons.check}
        onConfirm={submit}
        onClose={() => setAsking(false)}
      >
        <ChangeList changes={changes} />
      </ConfirmSheet>
      {question}
    </PageFrame>
  );
}

function PasswordLink({ person }: { person: PeoplePerson }) {
  const say = useMessage();
  const link = usePasswordLink(person);
  const [asking, setAsking] = useState(false);
  const { name, email } = person;
  if (!email) return null;

  async function send() {
    setAsking(false);
    // The sheet was the question
    const answer = await link.send(async () => true);
    if (answer.sent)
      say({ kind: "done", title: "Password link sent", detail: `${email} gets it now. It works for 30 minutes.` });
    else if (answer.error)
      say(notSentMessage(answer.error, { title: "Password link not sent", tryAgain: () => setAsking(true) }));
  }

  // Without email on the server there is no button (G-PEOPLE-C15)
  if (!link.available)
    return link.error ? <Notice text="We could not check if a password link can be sent. Open this page again later." /> : null;
  return (
    <View style={styles.part}>
      <Text accessibilityRole="header" style={styles.heading}>
        New password
      </Text>
      <Button
        label="Send password link"
        icon={icons.password}
        busy={link.busy}
        busyLabel="Sending…"
        testID="access-password-link"
        onPress={() => setAsking(true)}
      />
      <ConfirmSheet
        open={asking}
        title="Send a password link?"
        detail={`${email} gets a link that works once, for 30 minutes. With the new password ${name} is signed out on all devices.`}
        confirmLabel="Send link"
        confirmIcon={icons.send}
        onConfirm={() => void send()}
        onClose={() => setAsking(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { padding: space.lg, paddingBottom: space.xxl, gap: space.xl },
  part: { gap: space.md, alignItems: "stretch" },
  heading: { ...text.section, color: color.ink },
  answer: { paddingHorizontal: space.lg, paddingVertical: space.md },
});
