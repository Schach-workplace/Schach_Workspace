// M7-T14: who sees when I was here. It is always on for the whole company (D-CHAT-04), so the page only explains.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Avatar } from "../../../ui/Avatar";
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { SectionTitle } from "../../../ui/SectionTitle";
import { border, color, radius, size, space, stroke, text } from "../../../ui/theme";
import { useTextSize } from "../../../ui/useMotion";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { lastSeenWords } from "../logic/chatTime";

export function LastSeenScreen() {
  const { session, company } = useWorkspace();
  const { large } = useTextSize();
  // "When you are away" shows what the others would read if this person left now
  const [now] = useState(() => new Date());
  const companyName = session?.companies.find(({ id }) => id === company)?.name;
  const me = { id: session?.user.id ?? "", name: session?.user.name ?? "" };

  return (
    <PageFrame page="/last-seen" title="Last seen and online" subtitle="Shown under your name in a chat">
      <SectionTitle title="Who can see my last seen" />
      <View style={styles.group}>
        <View accessible style={styles.row}>
          <View style={styles.words}>
            <Text style={styles.name}>Everyone</Text>
            <Text style={styles.second}>{companyName ? `All people in ${companyName}` : "All people in your company"}</Text>
          </View>
        </View>
      </View>

      <SectionTitle title="Online" />
      <View style={styles.group}>
        <View accessible style={styles.row}>
          <icons.review size={size.icon} color={color.ink} strokeWidth={stroke.icon} />
          <View style={styles.words}>
            <Text style={styles.name}>Everyone sees when you are online</Text>
            <Text style={styles.second}>People see “Online” while you use the app</Text>
          </View>
        </View>
      </View>
      <View style={styles.notice}>
        <Notice
          kind="grey"
          icon={icons.info}
          text="Last seen and online are always on for everyone in your company. Nobody can switch them off."
        />
      </View>

      <SectionTitle title="How other people see you" />
      <View style={[styles.examples, large && styles.below]}>
        <Example caption="When you are here" words="Online" person={me} stacked={large} />
        <Example
          caption="When you are away"
          words={lastSeenWords(now.toISOString(), now)}
          person={me}
          stacked={large}
        />
      </View>
    </PageFrame>
  );
}

type ExampleProps = { caption: string; words: string; person: { id: string; name: string }; stacked: boolean };

// The name of a chat, as the top bar of the other person shows it
function Example({ caption, words, person, stacked }: ExampleProps) {
  return (
    <View accessible style={!stacked && styles.example}>
      <Text style={[styles.second, styles.caption]}>{caption}</Text>
      <View style={styles.card}>
        <Avatar person={person} size={PICTURE} on="bar" decorative />
        <View style={styles.words}>
          <Text style={styles.cardName}>{person.name.split(" ")[0]}</Text>
          <Text style={styles.cardSecond}>{words}</Text>
        </View>
      </View>
    </View>
  );
}

const PICTURE = 32; // not in the theme: only these two examples have it
const CARD = 62;
const CARD_GAP = 7;

const styles = StyleSheet.create({
  group: { borderTopWidth: border.line, borderTopColor: color.line },
  row: {
    minHeight: size.switchRow,
    paddingVertical: space.sm,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  words: { flex: 1, minWidth: 0 },
  name: { ...text.rowTitle, color: color.ink },
  second: { ...text.meta, color: color.sub },
  notice: { paddingTop: space.lg, paddingHorizontal: space.lg },
  examples: { flexDirection: "row", gap: space.near, paddingHorizontal: space.lg, paddingBottom: space.lg },
  below: { flexDirection: "column" },
  example: { flex: 1, minWidth: 0 },
  caption: { marginBottom: space.snug },
  card: {
    minHeight: CARD,
    padding: space.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: CARD_GAP,
    borderRadius: radius.tile,
    backgroundColor: color.bar,
  },
  cardName: { ...text.label, color: color.onBar },
  cardSecond: { ...text.time, color: color.onBarSub },
});
