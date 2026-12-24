// No drawing: follows KPIs
// M6-T04.2: all goals that this person may open, as rows of the page KPIs, with a search. Opens from More and from
// KPIs, All goals.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { MeasuredGoal } from "../../../../shared/goals/types";
import { useExecutionRead } from "../../execution";
import { FloatingButton } from "../../ui/FloatingButton";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { ProgressBar } from "../../ui/ProgressBar";
import { ScreenState } from "../../ui/ScreenState";
import { SearchField } from "../../ui/SearchField";
import { border, color, font, space, text } from "../../ui/theme";
import { HomePress } from "../home/HomePress";
import { isOffline, PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { endText, hasResult, noResultText, noWayText, percentOfWay, percentText, valueText } from "./goalMath";

/** attainment: from a new server, by the same rule as percentOfWay. A server of before does not send it. */
type ListedGoal = MeasuredGoal & { attainment?: number | null };

/** The same roles as saveGoal in backend/platform/goal_measurements.go. */
export const mayMakeGoal = (role: string | undefined) =>
  ["founder", "ceo", "admin", "head", "manager"].includes(role ?? "");

const plain = (words: string) => words.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const countWords = (count: number) => `${count} ${count === 1 ? "goal" : "goals"}`;

export function GoalsScreen() {
  const w = useWorkspace();
  const { company, work } = w;
  const { strip } = useConnection();
  const read = useExecutionRead<{ goals: ListedGoal[] | null }>("/goals");
  const [query, setQuery] = useState("");
  const [pulled, setPulled] = useState(false);
  if (pulled && !read.loading) setPulled(false);

  // The page reads again after every change of the work. The last list stays meanwhile, but never after a refusal
  const [kept, setKept] = useState<ListedGoal[] | null>(null);
  const answer = read.data ? (read.data.goals ?? []) : null;
  if (read.data?.goals && read.data.goals !== kept) setKept(read.data.goals);
  if (read.error && kept) setKept(null);
  const goals = answer ?? (read.error ? null : kept);

  const forWords = (goal: ListedGoal) =>
    goal.departmentId ? (work?.departments.find(({ id }) => id === goal.departmentId)?.name ?? "A department") : "Company";
  const words = plain(query).split(/\s+/).filter(Boolean);
  const found = goals?.filter((goal) => {
    const owner = work?.people.find(({ id }) => id === goal.ownerId)?.name ?? "";
    const all = plain(`${goal.name} ${forWords(goal)} ${owner}`);
    return words.every((word) => all.includes(word));
  });

  function body() {
    if (!goals || !found)
      return read.error ? (
        <ScreenState
          icon={isOffline(strip) ? icons.offline : read.denied ? icons.lock : icons.failed}
          title={read.denied ? "You cannot open the goals" : "The goals did not load"}
          detail={
            read.denied ? "Your access has changed." : isOffline(strip) ? "Check your connection." : "Try again in a moment."
          }
          action={{ label: "Try again", icon: icons.retry, onPress: read.retry }}
        />
      ) : (
        <Loading label="Loading the goals" />
      );
    if (!goals.length)
      return (
        <ScreenState
          icon={icons.goals}
          title="No goals yet"
          detail={
            mayMakeGoal(work?.me.role) ? "Make the first one with New goal." : "Goals that you may see are listed here."
          }
        />
      );
    return (
      <>
        <View style={styles.search}>
          <SearchField label="Find a goal" value={query} onChange={setQuery} />
        </View>
        {found.length ? (
          <View testID="goals-list" style={styles.list}>
            {found.map((goal) => (
              <OneGoal
                key={goal.id}
                goal={goal}
                forWords={forWords(goal)}
                onPress={() => router.push({ pathname: "/goals/[id]", params: { company, id: goal.id } })}
              />
            ))}
          </View>
        ) : (
          <Text accessibilityLiveRegion="polite" style={styles.nothing}>
            Nothing found. Try a shorter word.
          </Text>
        )}
      </>
    );
  }

  return (
    <PageFrame
      page="/goals"
      title="Goals"
      subtitle={goals && found ? (words.length ? `${found.length} of ${countWords(goals.length)}` : countWords(goals.length)) : undefined}
      offlineTitle="Goals need internet"
      onRefresh={() => {
        setPulled(true);
        read.retry();
        void w.refresh("attention").catch(() => undefined); // the strip tells a failure
      }}
      refreshing={pulled}
      floating={
        mayMakeGoal(work?.me.role) ? (
          <FloatingButton
            main={{
              label: "New goal",
              icon: icons.add,
              testID: "goals-new",
              onPress: () => router.push({ pathname: "/goals/form", params: { company } }),
            }}
          />
        ) : undefined
      }
    >
      {body()}
    </PageFrame>
  );
}

type OneGoalProps = { goal: ListedGoal; forWords: string; onPress: () => void };

function OneGoal({ goal, forWords, onPress }: OneGoalProps) {
  const result = hasResult(goal);
  const value = result ? valueText(goal.current, goal.unit) : "";
  const percent = result ? (goal.attainment ?? percentOfWay(goal)) : null;
  const way = !result ? noResultText : percent === null ? noWayText : `${percentText(percent)} of the way`;
  const start = `Started at ${endText(goal.baseline, goal)}`;
  const target = `Target ${endText(goal.target, goal)}`;
  return (
    <HomePress
      label={[goal.name, value, way.replace(/\.$/, ""), start, target, `For ${forWords}`].filter(Boolean).join(", ")}
      onPress={onPress}
      testID="goals-row"
      style={styles.row}
    >
      <View style={styles.line}>
        <Text style={styles.name}>{goal.name}</Text>
        {value ? <Text style={styles.value}>{value}</Text> : null}
      </View>
      {percent === null ? (
        <Text style={styles.way}>{way}</Text>
      ) : (
        <ProgressBar decorative value={percent} max={100} spokenLabel={goal.name} />
      )}
      <View style={styles.line}>
        <Text style={styles.end}>{start}</Text>
        {percent === null ? null : <Text style={styles.way}>{way}</Text>}
        <Text style={styles.end}>{target}</Text>
      </View>
      <Text style={styles.end}>{`For ${forWords}`}</Text>
    </HomePress>
  );
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: space.lg, paddingVertical: space.md },
  list: { borderTopWidth: border.line, borderTopColor: color.line },
  nothing: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingVertical: space.wide },
  // The rows of KPIs (features/kpis/GoalRow.tsx)
  row: {
    paddingVertical: space.md + 1,
    paddingHorizontal: space.lg,
    gap: space.snug + 1,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  line: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    columnGap: space.md,
  },
  name: { ...text.rowTitle, color: color.ink, flexGrow: 1, flexShrink: 1, flexBasis: "50%" },
  value: { ...text.section, lineHeight: space.xxl, color: color.ink, maxWidth: "100%" },
  end: { ...text.meta, color: color.sub },
  way: { ...text.meta, fontFamily: font.bold, color: color.ink },
});
