// No drawing: follows NewExpense
// M11-T12.2 and .3 (G-PEOPLE-01): invite somebody by email, and the page of an invitation that waits for an answer.
// Address: /people/invite, and /people/invite?id=... for one invitation.
import { router } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { grantableRoles, type Invitation } from "../../../invitationRules";
import { capacityValid } from "../../../peopleCapacity";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { FactRow } from "../../../ui/FactRow";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { StatusWord } from "../../../ui/StatusWord";
import { border, color, space, text } from "../../../ui/theme";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { WorkData } from "../../shell/workspaceTypes";
import { deadlineText } from "../../tasks/taskDetailWords";
import { AccessFields, hoursText, roleName } from "../add/AccessFields";
import { LeaderPage } from "../add/LeaderPage";
import { inviteErrorText, useInvitations, type InviteAnswer, type InviteFields } from "./useInvitations";

const PAGE = { page: "/people/invite", offlineTitle: "An invitation needs internet" };
const UNKNOWN = "We do not know if it worked. Check again is safe: nobody gets a second email.";

export type InvitePersonScreenProps = { id?: string }; // of an invitation that was sent

export function InvitePersonScreen({ id }: InvitePersonScreenProps) {
  return (
    <LeaderPage {...PAGE} title={id ? "Invitation" : "Invite a person"}>
      {(work) => (id ? <SentInvitation id={id} work={work} /> : <NewInvitation work={work} />)}
    </LeaderPage>
  );
}

/** What both pages do with an answer. True: it worked. */
function useInviteAnswer() {
  const { refresh } = useWorkspace();
  const say = useMessage();
  return (answer: InviteAnswer): boolean => {
    if (!answer) return false;
    if (answer.kind === "lost")
      say({ kind: "failed", title: "We do not know if it worked", detail: "Check your internet, then check again." });
    else if (answer.kind === "failed")
      say({ kind: "failed", title: "It did not work", detail: inviteErrorText(answer.error) });
    else {
      const { job } = answer;
      if (job.kind === "send") say({ kind: "done", title: "Invitation sent", detail: job.fields.email.trim() });
      else if (job.kind === "again")
        say({ kind: "done", title: "Invitation sent again", detail: job.invitation.email });
      else say({ kind: "done", title: "Invitation withdrawn", detail: job.invitation.email });
      // The list of the people shows it. When this fails, the list reads itself again later
      void refresh("attention").catch(() => {});
      return true;
    }
    return false;
  };
}

function NewInvitation({ work }: { work: WorkData }) {
  const { company } = useWorkspace();
  const { strip } = useConnection();
  const say = useMessage();
  const invitations = useInvitations();
  const { available, state, lost } = invitations;
  const tell = useInviteAnswer();
  const roles = grantableRoles(work.me.role);
  const [clean] = useState<InviteFields>({
    email: "",
    title: "",
    capacityInput: "40",
    role: "member",
    departmentId: "",
  });
  const [fields, setFields] = useState(clean);
  const [tried, setTried] = useState(false);
  const email = useRef<TextInputInstance>(null);
  const typed = JSON.stringify(fields) !== JSON.stringify(clean);
  const sent = useUnsavedForm(typed);
  const { freePage, question } = useLeaveQuestion(typed, () => setFields(clean));
  const locked = !!invitations.busy || !!lost;

  const address = fields.email.trim();
  const emailError = !address
    ? "Write the email address of the person."
    : /^[^\s@]+@[^\s@]+$/.test(address)
      ? undefined
      : "This is not an email address yet.";
  const hoursError = !capacityValid(fields);
  const note = lost
    ? "No answer yet"
    : !address
      ? "Email is missing"
      : emailError
        ? "Email is not complete"
        : hoursError
          ? "Hours are missing"
          : "The link works for 14 days";

  const set = (patch: Partial<InviteFields>) => {
    if (!locked) setFields((old) => ({ ...old, ...patch }));
  };

  async function send() {
    if (!lost && (emailError || hoursError)) {
      setTried(true);
      if (emailError) email.current?.focus();
      say({ kind: "missing", title: note, detail: emailError ?? hoursText });
      return;
    }
    if (phoneOffline(strip)) {
      say({ kind: "failed", title: "No internet", detail: "Nothing was sent. Your text stays here." });
      return;
    }
    if (state !== "ready") {
      say({ kind: "info", title: "One moment", detail: "We are checking if your server can send email." });
      if (state === "failed") invitations.retry();
      return;
    }
    if (!available) {
      say({ kind: "refused", title: "Nothing was sent", detail: "Your server cannot send email yet." });
      return;
    }
    if (!tell(await (lost ? invitations.check() : invitations.send(fields)))) return;
    sent();
    freePage();
    if (router.canGoBack()) router.back();
    else router.dismissTo({ pathname: "/people", params: { company } });
  }

  return (
    <PageFrame
      {...PAGE}
      title="Invite a person"
      testID="invite-form"
      strip={
        <ActionStrip note={invitations.busy ? "Sending the invitation" : note} noteIcon={icons.record}>
          <Button
            kind="primary"
            label={lost ? "Check again" : "Send invitation"}
            icon={lost ? icons.retry : icons.send}
            busy={!!invitations.busy}
            busyLabel={lost ? "Checking…" : "Sending…"}
            testID="invite-send"
            onPress={() => void send()}
          />
        </ActionStrip>
      }
    >
      <View style={styles.form}>
        {lost ? <Notice kind="red" icon={icons.lock} text={UNKNOWN} /> : null}
        {state === "failed" ? (
          <Notice
            kind="red"
            text="We could not check if your server can send email."
            action={{ label: "Try again", onPress: invitations.retry }}
          />
        ) : null}
        {available === false ? (
          <Notice
            kind="red"
            text="Your server cannot send email yet, so nothing can be sent. Add the person yourself instead."
            action={{
              label: "Add person",
              onPress: () => {
                sent();
                freePage();
                router.replace({ pathname: "/people/onboard", params: { company } });
              },
            }}
          />
        ) : null}
        <Text style={styles.intro}>The person gets an email with a link and joins when they accept.</Text>
        <Field
          ref={email}
          label="Email"
          required
          icon={icons.email}
          placeholder="name@company.com"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          value={fields.email}
          onChangeText={(next) => set({ email: next })}
          editable={!locked}
          error={tried ? emailError : undefined}
          testID="invite-email"
        />
        <AccessFields
          value={fields}
          onChange={(patch) =>
            set({
              role: patch.role ?? fields.role,
              departmentId: patch.departmentId ?? fields.departmentId,
              title: patch.title ?? fields.title,
              capacityInput: patch.capacityInput ?? fields.capacityInput,
            })
          }
          roles={roles}
          departments={work.departments}
          editable={!locked}
        />
      </View>
      {question}
    </PageFrame>
  );
}

function SentInvitation({ id, work }: { id: string; work: WorkData }) {
  const { company } = useWorkspace();
  const { strip } = useConnection();
  const say = useMessage();
  const invitations = useInvitations();
  const { available, state, lost, busy } = invitations;
  const tell = useInviteAnswer();
  const [asking, setAsking] = useState(false);
  // It stays on the page while the list is read again
  const row = invitations.rows.find((one) => one.id === id);
  const [kept, setKept] = useState<Invitation | undefined>(row);
  if (row && row !== kept) setKept(row);
  const invitation = row ?? (state === "loading" || lost ? kept : undefined);

  const leave = () => {
    if (router.canGoBack()) router.back();
    else router.dismissTo({ pathname: "/people", params: { company } });
  };

  if (!invitation)
    return (
      <PageFrame {...PAGE} title="Invitation">
        {state === "loading" ? (
          <Loading label="Loading the invitation" />
        ) : state === "failed" ? (
          <ScreenState
            icon={icons.failed}
            title="We could not load the invitation"
            detail="Check your internet, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: invitations.retry }}
          />
        ) : (
          <ScreenState
            icon={icons.email}
            title="This invitation is closed"
            detail="It was answered or withdrawn."
            action={{ label: "Back to People", onPress: leave }}
          />
        )}
      </PageFrame>
    );

  const { email, employeeName, employeeId, role, title, departmentId, capacityHours, invitedByName, expiresAt } =
    invitation;
  const expired = invitation.status === "expired";
  const zone = work.company.timezone || "Asia/Kolkata";

  async function start(what: () => Promise<InviteAnswer>) {
    if (phoneOffline(strip)) {
      say({ kind: "failed", title: "No internet", detail: "Nothing was changed. Try again when you are online." });
      return;
    }
    const answer = await what();
    if (tell(answer) && answer?.job.kind === "withdraw") leave();
  }
  function again(one: Invitation) {
    if (available) void start(() => invitations.again(one));
    else if (available === false)
      say({ kind: "refused", title: "Nothing was sent", detail: "Your server cannot send email yet." });
  }

  const facts = [
    { icon: icons.email, label: "Email", value: email },
    { icon: icons.security, label: "Role", value: roleName(role) },
    { icon: icons.place, label: "Department", value: work.departments.find((one) => one.id === departmentId)?.name },
    { icon: icons.person, label: "Job title", value: title },
    { icon: icons.time, label: "Hours a week", value: capacityHours === undefined ? "" : String(capacityHours) },
    { icon: icons.tag, label: "Employee ID", value: employeeId },
    { icon: icons.invite, label: "Invited by", value: invitedByName },
    { icon: icons.date, label: expired ? "Ended" : "Works until", value: deadlineText({ deadlineMode: "timed", dueAt: expiresAt }, zone, new Date()) },
  ];

  return (
    <PageFrame
      {...PAGE}
      title="Invitation"
      subtitle={employeeName || email}
      testID="invitation-page"
      strip={
        <ActionStrip note={lost ? "No answer yet" : expired ? "The link has ended" : "No answer from the person yet"}>
          {lost ? (
            <Button
              kind="primary"
              label="Check again"
              icon={icons.retry}
              busy={!!busy}
              busyLabel="Checking…"
              onPress={() => void start(invitations.check)}
            />
          ) : (
            <>
              {expired || busy ? null : (
                <Button
                  label="Withdraw"
                  icon={icons.close}
                  testID="invitation-withdraw"
                  onPress={() => setAsking(true)}
                />
              )}
              <Button
                kind="primary"
                label="Send again"
                icon={icons.send}
                busy={!!busy}
                busyLabel="Working…"
                testID="invitation-again"
                onPress={() => again(invitation)}
              />
            </>
          )}
        </ActionStrip>
      }
    >
      <View style={styles.top}>
        <Text style={styles.name}>{employeeName || email}</Text>
        <StatusWord of={expired ? "expired" : "invited"} withIcon />
      </View>
      {lost ? (
        <View style={styles.notice}>
          <Notice kind="red" text={UNKNOWN} />
        </View>
      ) : null}
      {available === false ? (
        <View style={styles.notice}>
          <Notice kind="red" text="Your server cannot send email yet, so nothing can be sent again." />
        </View>
      ) : null}
      <View style={styles.facts}>
        {facts.map(({ icon, label, value }) =>
          value ? <FactRow key={label} check icon={icon} label={label} value={value} /> : null,
        )}
      </View>
      <ConfirmSheet
        open={asking}
        title="Withdraw this invitation?"
        detail={`The link stops working. ${email} cannot join with it any more.`}
        confirmLabel="Withdraw"
        confirmIcon={icons.close}
        danger
        onConfirm={() => {
          setAsking(false);
          void start(() => invitations.withdraw(invitation));
        }}
        onClose={() => setAsking(false)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  form: { padding: space.lg, paddingBottom: space.xxl, gap: space.fields },
  intro: { ...text.longText, color: color.sub },
  top: { padding: space.lg, gap: space.snug, alignItems: "flex-start" },
  name: { ...text.detailName, color: color.ink, maxWidth: "100%" }, // a long email breaks into two lines
  notice: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  facts: { borderTopWidth: border.line, borderTopColor: color.line },
});
