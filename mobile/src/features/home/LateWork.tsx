import { StyleSheet, Text, View } from "react-native";
import { Avatar } from "../../ui/Avatar";
import { ListRow } from "../../ui/ListRow";
import { avatar, color, text, tone } from "../../ui/theme";
import { HomeTitle } from "./HomeTitle";
import type { LateList } from "./listRules";

export type LateWorkProps = {
  list: LateList | null; // null: nothing is late, so the part is not there
  onOpen: (task: string) => void;
  onAll: (onlyLate: boolean) => void;
};

// M3-T02.4: at most three late tasks, the longest late one first. The red words also say it in words.
// It needs no loading and cannot fail: the tasks are there already.
export function LateWork({ list, onOpen, onAll }: LateWorkProps) {
  if (!list) return null;
  const { title, rows, link } = list;
  return (
    <View>
      <HomeTitle
        title={title}
        link={link ? { label: link.label, onPress: () => onAll(link.late), testID: "home-late-all" } : undefined}
      />
      {rows.map(({ id, title: task, owner, bad, who }, i) => (
        <ListRow
          key={id}
          look="tight"
          title={task}
          lead={owner ? <Avatar person={owner} size={avatar.row} decorative /> : undefined}
          second={
            <Text style={styles.second}>
              <Text style={styles.bad}>{bad}</Text>
              {who ? `, ${who}` : ""}
            </Text>
          }
          spokenLabel={[task, bad, who].filter(Boolean).join(", ")}
          first={i === 0}
          onPress={() => onOpen(id)}
          testID="home-late"
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  second: { ...text.meta, color: color.sub, flexShrink: 1 },
  bad: { ...text.metaStrong, color: tone.red[0] },
});
