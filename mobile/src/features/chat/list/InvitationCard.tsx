import { StyleSheet, Text, View } from "react-native";
import type { RoomInvitation } from "../../../../../shared/communication/membership";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { icons } from "../../../ui/icons";
import { color, space, text } from "../../../ui/theme";

export type InvitationCardProps = {
  invitation: Pick<RoomInvitation, "roomTitle" | "inviterName">;
  busy: boolean;
  onJoin: () => void;
  onDecline: () => void;
};

// Somebody invites the person to a private chat (G-CHAT-C17). It stands on top of the chat list.
export function InvitationCard({ invitation, busy, onJoin, onDecline }: InvitationCardProps) {
  const chat = invitation.roomTitle || "Private chat";
  return (
    <Card strong testID="chat-invitation">
      <View style={styles.words}>
        <Text style={styles.title}>{chat}</Text>
        <Text style={styles.detail}>
          {invitation.inviterName ? `${invitation.inviterName} invites you to this chat.` : "You are invited to this chat."}
        </Text>
      </View>
      <View style={styles.buttons}>
        <Button
          label="Decline"
          icon={icons.close}
          spokenLabel={`Decline the invitation to ${chat}`}
          busy={busy}
          onPress={onDecline}
        />
        <Button
          label="Join"
          kind="primary"
          icon={icons.check}
          spokenLabel={`Join ${chat}`}
          busy={busy}
          onPress={onJoin}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  words: { gap: space.xxs },
  title: { ...text.rowTitle, color: color.ink },
  detail: { ...text.meta, color: color.sub },
  buttons: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: space.near },
});
