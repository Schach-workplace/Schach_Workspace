import { StyleSheet, Text, View } from "react-native";
import type { AttentionRoute } from "../../attentionRoute";
import { Avatar } from "../../ui/Avatar";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { avatar, border, color, radius, size, space, stroke, text, tone } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import { HomePress } from "./HomePress";
import { HomeSection } from "./HomeSection";
import type { NeedsYou } from "./listRules";
import type { HomeList } from "./useHomeLists";

export type NeedsYouNowProps = {
  list: HomeList<NeedsYou>;
  onOpen: (route: AttentionRoute | undefined) => void; // without a route: the Inbox
};

// M3-T02.2: the one most urgent thing that waits for this person, and how many more there are.
export function NeedsYouNow({ list, onOpen }: NeedsYouNowProps) {
  const { large } = useTextSize();
  return (
    <HomeSection
      title="Needs you now"
      list={list}
      words={{
        loading: "Loading what needs you",
        failed: "What needs you could not be loaded.",
        offline: "What needs you shows when you have internet.",
        empty: "Nothing waits for you.",
      }}
      isEmpty={({ first }) => !first}
    >
      {({ first, others }) => {
        if (!first) return null;
        const face = !!first.owner && !large;
        return (
          <View style={styles.card}>
            <View style={styles.inside}>
              <View style={styles.who}>
                {face ? (
                  <Avatar person={{ id: first.owner, name: first.owner }} size={avatar.request} decorative />
                ) : null}
                <View style={styles.words}>
                  <Text style={styles.title}>{first.title}</Text>
                  <Text style={styles.waits}>
                    {first.waits}
                    {first.late ? (
                      <>
                        {", "}
                        <Text style={styles.late}>{first.late}</Text>
                      </>
                    ) : null}
                  </Text>
                </View>
              </View>
              <Button
                label={first.action}
                spokenLabel={`${first.action}: ${first.title}`}
                kind="dark"
                icon={icons.next}
                iconAfter
                onPress={() => onOpen(first.route)}
                style={face ? styles.underWords : undefined}
                testID="home-needs-open"
              />
            </View>
            {others ? (
              <HomePress label={others} onPress={() => onOpen(undefined)} style={styles.others} testID="home-needs-others">
                <Text style={styles.othersWords}>{others}</Text>
                <icons.open size={size.fieldIcon} color={color.ink} strokeWidth={stroke.icon} />
              </HomePress>
            ) : null}
          </View>
        );
      }}
    </HomeSection>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: space.lg,
    backgroundColor: color.card,
    borderWidth: border.control,
    borderColor: color.ink,
    borderRadius: radius.panel,
    overflow: "hidden",
  },
  inside: { paddingTop: space.lg, paddingHorizontal: space.lg, paddingBottom: space.wide, gap: space.wide },
  who: { flexDirection: "row", alignItems: "center", gap: space.md },
  words: { flex: 1, minWidth: 0 },
  title: { ...text.workTitle, color: color.ink },
  waits: { ...text.note, color: color.sub },
  late: { ...text.label, color: tone.red[0] },
  underWords: { marginLeft: avatar.request + space.md },
  others: {
    minHeight: size.notice,
    paddingVertical: space.snug,
    paddingLeft: space.lg,
    paddingRight: space.wide,
    borderTopWidth: border.line,
    borderTopColor: color.line,
    flexDirection: "row",
    alignItems: "center",
    gap: space.near,
  },
  othersWords: { ...text.label, color: color.ink, flex: 1 },
});
