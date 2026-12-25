import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { border, color, radius, size, space, stroke, text } from "../../ui/theme";
import { TextButton } from "../../ui/TextButton";
import { useTextSize } from "../../ui/useMotion";
import { HomePress } from "./HomePress";
import { HomeSection } from "./HomeSection";
import type { DayMeeting, YourDayList } from "./listRules";
import type { HomeList } from "./useHomeLists";

export type YourDayProps = {
  list: HomeList<YourDayList>;
  onCalendar: () => void;
  onOpen: (meeting: DayMeeting) => void;
  onJoin: (meeting: DayMeeting) => void;
};

// M3-T02.3: the meetings of today on a line of time. The number of people is not shown: the server does
// not send it (G-HOME-B01), and `capacity` is only how many are allowed.
export function YourDay({ list, onCalendar, onOpen, onJoin }: YourDayProps) {
  return (
    <HomeSection
      title="Your day"
      link={{ label: "Calendar", onPress: onCalendar }}
      list={list}
      words={{
        loading: "Loading your meetings",
        failed: "Your meetings could not be loaded.",
        offline: "Your meetings show when you have internet.",
        empty: "No meetings today.",
      }}
      isEmpty={({ rows }) => !rows.length}
    >
      {({ rows, more }) => (
        <View style={styles.list}>
          {rows.map((meeting, i) => (
            <MeetingRow
              key={meeting.id}
              meeting={meeting}
              first={i === 0}
              last={i === rows.length - 1}
              clockWidth={rows.some(({ clock }) => clock.length > 4) ? CLOCK_WIDTH_LONG : CLOCK_WIDTH}
              onOpen={() => onOpen(meeting)}
              onJoin={() => onJoin(meeting)}
            />
          ))}
          {more ? (
            <TextButton label={`${more} more today`} onPress={onCalendar} style={styles.more} testID="home-day-more" />
          ) : null}
        </View>
      )}
    </HomeSection>
  );
}

type MeetingRowProps = {
  meeting: DayMeeting;
  first: boolean;
  last: boolean;
  clockWidth: number;
  onOpen: () => void;
  onJoin: () => void;
};

function MeetingRow({ meeting, first, last, clockWidth, onOpen, onJoin }: MeetingRowProps) {
  const { scale, large } = useTextSize();
  const { title, clock, half, when, join } = meeting;
  const below = large && join;
  return (
    <View style={[styles.row, below && styles.rowLarge]}>
      <HomePress
        label={`${title}, ${clock} ${half}, ${when}`}
        onPress={onOpen}
        style={[styles.meeting, !below && styles.wide]}
        testID="home-meeting"
      >
        <View style={{ width: clockWidth * Math.max(1, scale) }}>
          <Text style={styles.clock}>{clock}</Text>
          <Text style={styles.half}>{half}</Text>
        </View>
        <View style={styles.rail}>
          {first && last ? null : <View style={[styles.line, first && styles.lineFirst, last && styles.lineLast]} />}
          <View style={[styles.dot, first && styles.dotFirst]} />
        </View>
        <View style={styles.words}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.when}>{when}</Text>
        </View>
        {join ? null : <icons.open size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />}
      </HomePress>
      {join ? (
        <Button
          label="Join"
          spokenLabel={`Join ${title}`}
          kind="dark"
          onPress={onJoin}
          style={below ? styles.joinBelow : styles.join}
          testID="home-join"
        />
      ) : null}
    </View>
  );
}

const CLOCK_WIDTH = 42; // "4:30"
const CLOCK_WIDTH_LONG = 54; // "11:30": the same for all rows, so that the dots stay on one line
const ROW = 76;
const DOT = 16;

const styles = StyleSheet.create({
  list: { paddingLeft: space.xl, paddingRight: space.lg },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  rowLarge: { flexDirection: "column", alignItems: "stretch", gap: 0 },
  meeting: {
    minHeight: ROW,
    paddingVertical: space.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  wide: { flex: 1 },
  clock: { ...text.cardTitle, lineHeight: 20, color: color.ink },
  half: { ...text.metaSemi, lineHeight: 17, color: color.sub },
  rail: { width: DOT, alignSelf: "stretch", justifyContent: "center" },
  // From dot to dot: each line goes over the space of the row into the next one
  line: { position: "absolute", left: 7, top: -space.sm, bottom: -space.sm, width: border.control, backgroundColor: color.control },
  lineFirst: { top: "50%" },
  lineLast: { bottom: "50%" },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: radius.pill,
    borderWidth: border.callTile,
    borderColor: color.ink,
    backgroundColor: color.page,
  },
  dotFirst: { backgroundColor: color.ink },
  words: { flex: 1, minWidth: 0 },
  title: { ...text.rowTitle, color: color.ink },
  when: { ...text.meta, color: color.sub },
  join: { alignSelf: "center" },
  joinBelow: { alignSelf: "flex-end", marginBottom: space.md },
  more: { alignSelf: "flex-start" },
});
