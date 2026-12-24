import { ScrollView, StyleSheet, type ImageSourcePropType } from "react-native";
import { Avatar } from "../../../ui/Avatar";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { avatar, color, size } from "../../../ui/theme";

export type MentionListProps = {
  people: readonly { id: string; name: string }[];
  photos?: Record<string, ImageSourcePropType | null | undefined>;
  everyone: boolean; // only for the owner and the moderators of the chat
  onChoose: (name: string, userId?: string) => void; // without a user ID it is everyone
};

// Opens above the message box after @.
export function MentionList({ people, photos, everyone, onChoose }: MentionListProps) {
  if (!everyone && !people.length) return null;
  return (
    <ScrollView
      accessibilityLabel="People you can mention"
      keyboardShouldPersistTaps="always" // the keyboard stays while a name is chosen
      style={styles.list}
      testID="message-mentions"
    >
      {everyone ? (
        <ListRow
          first
          title="Everyone"
          second="Once in 5 minutes"
          lead={<IconBox icon={icons.people} />}
          spokenLabel="Mention everyone. You can do this once in 5 minutes"
          onPress={() => onChoose("everyone")}
        />
      ) : null}
      {people.map(({ id, name }, index) => (
        <ListRow
          key={id}
          first={!everyone && index === 0}
          title={name}
          lead={<Avatar person={{ id, name, photo: photos?.[id] }} size={avatar.row} decorative />}
          spokenLabel={`Mention ${name}`}
          onPress={() => onChoose(name, id)}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // About three names. More of them scroll, so that the last messages stay in view
  list: { flexGrow: 0, maxHeight: 3 * size.row, backgroundColor: color.card },
});
