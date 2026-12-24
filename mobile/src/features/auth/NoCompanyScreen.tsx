// No drawing: follows JoinInvite
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { StatusBar } from "expo-status-bar";
import { StyleSheet, Text, View } from "react-native";
import { workspaceRoleLabels } from "../../../../shared/workspaceNavigation";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { FactRow } from "../../ui/FactRow";
import { IconBox } from "../../ui/IconBox";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { Screen } from "../../ui/Screen";
import { ScreenState } from "../../ui/ScreenState";
import { TextButton } from "../../ui/TextButton";
import { icons } from "../../ui/icons";
import { color, space, text } from "../../ui/theme";
import { SignOutSheet } from "../more/SignOutSheet";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { instantDay } from "../tasks/taskDetailWords";
import { useMyInvitations, type Invitation } from "./useMyInvitations";

const phoneZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";

/** A signed-in person who is in no company sees the invitations. The tab layout shows it in place of the tabs. */
export function NoCompanyScreen() {
  const w = useWorkspace();
  const mine = useMyInvitations(w);
  const { answering, error, invitations, locked, state, unreachable } = mine;
  const say = useMessage();
  const [declining, setDeclining] = useState<Invitation | null>(null);
  const [declineSent, setDeclineSent] = useState(false); // an older error does not belong in the sheet
  const [signingOut, setSigningOut] = useState(false);
  const email = w.session?.user.email;
  const problem = error && unreachable ? "The server did not answer. Check your internet, then try again." : error;

  // After Join the app opens the company by itself, so only Decline needs a word
  const finished = useEffectEvent((answer: "accept" | "decline") => {
    if (error || answer === "accept") return;
    setDeclining(null);
    say({ kind: "done", title: "Invitation declined" });
  });
  const before = useRef(answering);
  useEffect(() => {
    const last = before.current;
    before.current = answering;
    if (last && !answering) finished(last.answer);
  }, [answering]);

  return (
    <>
      <Screen
        testID="no-company"
        title="Join a company"
        contentStyle={styles.content}
        onRefresh={mine.reload}
        refreshing={state === "list" && locked && !answering}
      >
        <StatusBar style="light" />
        {state === "loading" ? (
          <Loading label="Checking your invitations" />
        ) : state === "failed" ? (
          <ScreenState
            icon={icons.failed}
            title="We could not load your invitations"
            detail="Check your internet, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: mine.reload }}
          />
        ) : state === "empty" ? (
          <ScreenState
            icon={icons.email}
            title="No invitations"
            detail={`Ask your company admin to invite this email address${email ? `: ${email}` : "."}`}
            action={{ label: "Check again", icon: icons.retry, onPress: mine.reload }}
          />
        ) : (
          <>
            {problem && !declining ? <Notice kind="red" text={problem} /> : null}
            {invitations.map((one) => (
              <InvitationCard
                key={one.id}
                invitation={one}
                joining={answering?.id === one.id && answering.answer === "accept"}
                onJoin={() => {
                  if (!locked) void mine.accept(one);
                }}
                onDecline={() => {
                  if (locked) return;
                  setDeclineSent(false);
                  setDeclining(one);
                }}
              />
            ))}
          </>
        )}
        <TextButton
          testID="no-company-sign-out"
          label="Sign out"
          onPress={() => {
            if (!answering) setSigningOut(true);
          }}
          style={styles.signOut}
        />
      </Screen>
      <ConfirmSheet
        open={!!declining}
        title={declining?.companyName ? `Decline ${declining.companyName}?` : "Decline this invitation?"}
        detail="You cannot join with this invitation any more. The company can invite you again."
        confirmLabel="Decline"
        confirmIcon={icons.close}
        danger
        busy={answering?.answer === "decline"}
        busyLabel="Declining…"
        error={(declineSent && problem) || undefined}
        onConfirm={() => {
          if (!declining || locked) return;
          setDeclineSent(true);
          void mine.decline(declining);
        }}
        onClose={() => setDeclining(null)}
      />
      <SignOutSheet open={signingOut} onClose={() => setSigningOut(false)} />
    </>
  );
}

type InvitationCardProps = { invitation: Invitation; joining: boolean; onJoin: () => void; onDecline: () => void };

function InvitationCard({ invitation, joining, onJoin, onDecline }: InvitationCardProps) {
  const { companyName, expiresAt, invitedByName, role, title } = invitation;
  const company = companyName || "A company";
  const until = instantDay(expiresAt, phoneZone(), new Date());
  return (
    <Card flush testID="no-company-invitation">
      <View style={styles.company}>
        <IconBox icon={icons.place} />
        <View style={styles.words}>
          <Text accessibilityRole="header" style={styles.name}>
            {company}
          </Text>
          {invitedByName ? <Text style={styles.quiet}>{`Invited by ${invitedByName}`}</Text> : null}
        </View>
      </View>
      <FactRow icon={icons.account} label="Role" value={workspaceRoleLabels[role] ?? role} />
      {title ? <FactRow icon={icons.person} label="Job title" value={title} /> : null}
      {until ? <FactRow icon={icons.date} label="Last day" value={until} /> : null}
      <View style={styles.actions}>
        {joining ? null : (
          <Button label="Decline" icon={icons.close} spokenLabel={`Decline ${company}`} onPress={onDecline} />
        )}
        <Button
          kind="dark"
          label="Join"
          icon={icons.check}
          spokenLabel={`Join ${company}`}
          busy={joining}
          busyLabel="Joining…"
          onPress={onJoin}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingVertical: space.xl, gap: space.xl },
  company: { padding: space.lg, flexDirection: "row", alignItems: "center", gap: space.md },
  words: { flex: 1, minWidth: 0 },
  name: { ...text.cardTitle, color: color.ink },
  quiet: { ...text.meta, color: color.sub },
  actions: { padding: space.lg, flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: space.near },
  signOut: { alignSelf: "center" },
});
