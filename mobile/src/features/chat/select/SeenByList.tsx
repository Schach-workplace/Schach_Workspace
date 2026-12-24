import { StyleSheet, Text, View } from "react-native";
import type { ReceiptsView } from "../../../../../shared/communication/receipts";
import { Avatar } from "../../../ui/Avatar";
import { ListRow } from "../../../ui/ListRow";
import { SectionTitle } from "../../../ui/SectionTitle";
import { avatar, color, space, text } from "../../../ui/theme";

export type SeenByListProps = {
  receipts: ReceiptsView;
  sequence: number; // of the message
  names: Record<string, string>;
};

// Who has seen my message and who has only received it (G-CHAT-C31)
export function SeenByList({ receipts, sequence, names }: SeenByListProps) {
  const seen = receipts.members.filter((one) => one.read >= sequence);
  const received = receipts.members.filter((one) => one.read < sequence && one.delivered >= sequence);
  const part = (title: string, members: typeof seen) =>
    members.length ? (
      <View>
        <SectionTitle title={title} />
        {members.map(({ userId }, index) => {
          const name = names[userId] ?? "Company member";
          return (
            <ListRow
              key={userId}
              first={index === 0}
              title={name}
              lead={<Avatar person={{ id: userId, name }} size={avatar.row} decorative />}
            />
          );
        })}
      </View>
    ) : null;
  return (
    <>
      {part("Seen", seen)}
      {part("Received", received)}
      {seen.length || received.length ? null : <Text style={styles.nobody}>Nobody has received it yet.</Text>}
    </>
  );
}

const styles = StyleSheet.create({
  nobody: { ...text.body, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.xl },
});
