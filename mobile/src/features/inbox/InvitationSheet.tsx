// M5-T01.4 (G-INBOX-C09): answer an invitation to another company. The sending stays in useMyInvitations.
import { useEffect, useEffectEvent, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { useMessage } from "../../ui/Message";
import { Meta } from "../../ui/Meta";
import { Sheet } from "../../ui/Sheet";
import { space } from "../../ui/theme";
import { useMyInvitations, type Invitation } from "../auth/useMyInvitations";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { roleName } from "./inboxModel";

export type InvitationSheetProps = {
  invitation: Invitation;
  until: string; // "Fri 1 Jan 2027, 5:30 pm"
  onClose: () => void;
  onAnswered: () => void; // the row is gone now
};

export function InvitationSheet({ invitation, until, onClose, onAnswered }: InvitationSheetProps) {
  const { answering, accept, decline, error, unreachable } = useMyInvitations(useWorkspace());
  const say = useMessage();
  const company = invitation.companyName || "the company";

  // The answer is sent when `answering` ends without an error
  const finished = useEffectEvent((answer: "accept" | "decline") => {
    if (error) return;
    // After Accept the app normally opens the new company, and this page is gone before it gets here
    say({ kind: "done", title: answer === "accept" ? `You joined ${company}` : "Invitation declined" });
    onAnswered();
  });
  const before = useRef(answering);
  useEffect(() => {
    const last = before.current;
    before.current = answering;
    if (last && !answering) finished(last.answer);
  }, [answering]);

  const send = answering?.answer;
  return (
    <Sheet
      open
      title={invitation.companyName ? `Join ${invitation.companyName}?` : "Join this company?"}
      onClose={onClose}
      busy={!!answering}
      error={
        error ? (unreachable ? "The server did not answer. Check your internet, then try again." : error) : undefined
      }
      actions={
        <>
          {send === "accept" ? null : (
            <Button
              label="Decline"
              icon={icons.close}
              busy={send === "decline"}
              busyLabel="Declining…"
              onPress={() => void decline(invitation)}
              testID="inbox-invitation-decline"
            />
          )}
          {send === "decline" ? null : (
            <Button
              kind="primary"
              label="Accept"
              icon={icons.check}
              busy={send === "accept"}
              busyLabel="Joining…"
              onPress={() => void accept(invitation)}
              testID="inbox-invitation-accept"
            />
          )}
        </>
      }
    >
      <View style={styles.facts}>
        <Meta icon={icons.person}>{`Your role: ${roleName(invitation.role)}`}</Meta>
        {invitation.invitedByName ? <Meta icon={icons.invite}>{`Invited by ${invitation.invitedByName}`}</Meta> : null}
        {until ? <Meta icon={icons.date}>{`Open until ${until}`}</Meta> : null}
        <Meta icon={icons.switchCompany}>After you accept, the app opens this company</Meta>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  facts: { paddingHorizontal: space.lg, paddingTop: space.xs, paddingBottom: space.xl, gap: space.near },
});
