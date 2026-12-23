import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { Avatar } from "../../ui/Avatar";
import { icons } from "../../ui/icons";
import { color, size, space, stroke, text, tone } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import { HomePress } from "./HomePress";
import { HomeSection } from "./HomeSection";
import type { TeamMember } from "./listRules";
import type { HomeList } from "./useHomeLists";

export type TeamWeekProps = {
  list: HomeList<TeamMember[]>;
  onOpen: (person: string) => void;
  onWorkload: () => void;
};

// M3-T02.4 (D-HOME-04): the hours that are left, as a part of the own weekly hours of each person. Too much
// work is a red ring, a warning sign and, for the screen reader, words. Without weekly hours the ring is grey.
export function TeamWeek({ list, onOpen, onWorkload }: TeamWeekProps) {
  const { scale, large } = useTextSize();
  const width = large ? "50%" : scale >= 1.2 ? "33.3%" : "20%";
  return (
    <HomeSection
      title="Your team this week"
      link={{ label: "Workload", onPress: onWorkload, testID: "home-workload" }}
      list={list}
      words={{
        loading: "Loading your team",
        failed: "The hours of your team could not be loaded.",
        offline: "The hours of your team show when you have internet.",
        empty: "No planned work this week.",
      }}
      isEmpty={(team) => !team.length}
    >
      {(team) => (
        <View style={styles.team}>
          {team.map((person) => (
            <HomePress
              key={person.id}
              label={person.spoken}
              onPress={() => onOpen(person.id)}
              style={[styles.person, { width }]}
              testID="home-team-person"
            >
              <Ring person={person} />
              <Text style={styles.name}>{person.name.trim().split(/\s+/)[0]}</Text>
              <View style={styles.hours}>
                {person.tooMuch ? <icons.failed size={14} color={tone.red[0]} strokeWidth={stroke.strong} /> : null}
                <Text style={[styles.number, person.tooMuch && styles.tooMuch]}>{person.hours}</Text>
              </View>
            </HomePress>
          ))}
        </View>
      )}
    </HomeSection>
  );
}

const RING = { box: 62, middle: 31, radius: 27, width: 5 } as const;
const ROUND = 2 * Math.PI * RING.radius;

function Ring({ person: { id, name, share, tooMuch } }: { person: TeamMember }) {
  const circle = { cx: RING.middle, cy: RING.middle, r: RING.radius, fill: "none", strokeWidth: RING.width };
  return (
    <View style={styles.ring}>
      <View style={StyleSheet.absoluteFill}>
        <Svg width={RING.box} height={RING.box}>
          <Circle {...circle} stroke={color.line} />
          {share > 0 ? (
            <Circle
              {...circle}
              stroke={tooMuch ? tone.red[0] : color.ink}
              strokeLinecap="round"
              strokeDasharray={`${share * ROUND} ${ROUND}`}
              transform={`rotate(-90 ${RING.middle} ${RING.middle})`}
            />
          ) : null}
        </Svg>
      </View>
      <Avatar person={{ id, name }} size={size.iconBox} decorative />
    </View>
  );
}

const styles = StyleSheet.create({
  team: {
    paddingTop: space.xs,
    paddingHorizontal: space.md - space.xxs,
    paddingBottom: space.xxl,
    flexDirection: "row",
    flexWrap: "wrap",
    rowGap: space.md,
  },
  person: { paddingHorizontal: space.xxs, alignItems: "center" },
  ring: { width: RING.box, height: RING.box, alignItems: "center", justifyContent: "center", marginBottom: space.snug },
  name: { ...text.metaStrong, color: color.ink, textAlign: "center" },
  hours: { flexDirection: "row", alignItems: "center", gap: space.xs },
  number: { ...text.metaSemi, color: color.sub },
  tooMuch: { color: tone.red[0] },
});
