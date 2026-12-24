// M5-T01.3: one row of the Inbox. What it says comes from inboxModel.ts.
import { StyleSheet, Text } from "react-native";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Meta } from "../../ui/Meta";
import { TextButton } from "../../ui/TextButton";
import { color, size, stroke, text } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import { spokenRow, type InboxRow as Row, type InboxView } from "./inboxModel";

export type InboxRowProps = {
  row: Row;
  view: InboxView;
  first: boolean;
  onOpen: (row: Row) => void;
  /** Later, Hand over and Remove. Left out without internet. */
  onMore?: (row: Row) => void;
};

export function InboxRow({ row, view, first, onOpen, onMore }: InboxRowProps) {
  const { large } = useTextSize();
  // Without a place to go a tap still marks an update as read
  const acts = !!row.route || !!row.invitation || row.marks.work.length > 0 || row.marks.chat.length > 0;
  const isNew = view === "all" && row.unread;
  return (
    <ListRow
      title={row.title}
      lead={<IconBox icon={icons[row.icon]} of={row.tone} />}
      second={
        row.lines.length || isNew ? (
          <>
            {isNew ? <Text style={styles.new}>New</Text> : null}
            {row.lines.map(({ icon, text: words, late }) => (
              <Meta key={icon + words} icon={icons[icon]} late={late}>
                {words}
              </Meta>
            ))}
          </>
        ) : undefined
      }
      // Large words leave no room at the end of the row, so there is the arrow. The shared row draws it
      // only when nothing else stands at the end
      trail={
        !large ? (
          row.word || undefined
        ) : row.word && acts && row.item && onMore ? (
          <icons.open size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
        ) : undefined
      }
      end={
        row.item && onMore ? (
          // Three dots without a word. The shared row has no long press
          <TextButton
            label=""
            icon={icons.moreActions}
            spokenLabel={`More for ${row.title}`}
            onPress={() => onMore(row)}
            testID="inbox-row-more"
          />
        ) : undefined
      }
      onPress={acts ? () => onOpen(row) : undefined}
      spokenLabel={spokenRow(row, view)}
      first={first}
      testID="inbox-row"
    />
  );
}

const styles = StyleSheet.create({
  new: { ...text.metaStrong, color: color.ink },
});
