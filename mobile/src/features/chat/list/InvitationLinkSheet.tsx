import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { parseRoomInvitation } from "../../../../../shared/communication/membership";
import { Button } from "../../../ui/Button";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Sheet } from "../../../ui/Sheet";
import { space } from "../../../ui/theme";

export type InvitationLinkSheetProps = {
  company: string;
  busy: boolean;
  onJoin: (token: string) => Promise<string>; // what went wrong, or ""
  onClose: () => void;
};

// The person pastes a link that somebody sent. Mounted only while it is open, so the link does not stay.
export function InvitationLinkSheet({ company, busy, onJoin, onClose }: InvitationLinkSheetProps) {
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [problem, setProblem] = useState("");
  const join = () => {
    setProblem("");
    const invitation = parseRoomInvitation(link);
    if (!invitation) setError(link.trim() ? "This is not an invitation link. Copy the whole link." : "Paste the link first.");
    else if (invitation.companyId && invitation.companyId !== company)
      setError("This link belongs to another company. Switch the company first.");
    else void onJoin(invitation.token).then(setProblem);
  };
  return (
    <Sheet
      open
      title="Use an invitation link"
      onClose={onClose}
      busy={busy}
      error={problem}
      actions={
        <>
          <Button label="Go back" icon={icons.close} onPress={onClose} />
          <Button label="Join" kind="primary" icon={icons.check} busy={busy} busyLabel="Joining…" onPress={join} />
        </>
      }
    >
      <View style={styles.body}>
        <Field
          label="Invitation link"
          placeholder="Paste the link here"
          icon={icons.guestLink}
          value={link}
          error={error}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={(value) => {
            setLink(value);
            setError("");
          }}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({ body: { paddingHorizontal: space.lg, paddingBottom: space.xl } });
