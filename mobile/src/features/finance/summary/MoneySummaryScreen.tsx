// No drawing: follows Reports
// M5-T08.2: the money of one financial year. People without budgets see only their own three numbers.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { formatWorkDate } from "../../../workDates";
import { BarRow } from "../../../ui/BarRow";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { FloatingButton } from "../../../ui/FloatingButton";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { SelectField } from "../../../ui/SelectField";
import { statusLook, type StatusName } from "../../../ui/StatusBox";
import { StatusWord } from "../../../ui/StatusWord";
import { TextButton } from "../../../ui/TextButton";
import { border, color, size, space, text } from "../../../ui/theme";
import { Tile } from "../../../ui/Tile";
import { hasMoneyRights } from "../../expenses/expenseRules";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { WorkData } from "../../shell/workspaceTypes";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { moneySummary, summaryYears, thisYear, yearDays, yearWords, type SummaryBar } from "./moneySummary";

export type MoneySummaryScreenProps = {
  year?: string; // in which the financial year starts: "2026"
  departmentId?: string;
  personal?: boolean; // starts with only the own expenses
};

const PAGE = { page: "/finance/summary", title: "Money summary", offlineTitle: "The money summary needs internet" };

export function MoneySummaryScreen(props: MoneySummaryScreenProps) {
  const w = useWorkspace();
  const work = w.work?.company.id === w.company ? w.work : null;
  if (!work)
    return (
      <PageFrame {...PAGE}>
        <Loading label="Loading the numbers" />
      </PageFrame>
    );
  if (work.me.role === "viewer" || work.financeScope === "none")
    return (
      <PageFrame {...PAGE}>
        <ScreenState
          icon={icons.lock}
          title="You cannot see money"
          detail="Your role has no right to Finance. Ask an admin when you need it."
        />
      </PageFrame>
    );
  return <Summary key={[w.company, w.session?.user.id, w.policyEpoch].join(":")} work={work} {...props} />;
}

function Summary({ work, year: askedYear, departmentId: askedDepartment = "", personal: asked = false }: {
  work: WorkData;
} & MoneySummaryScreenProps) {
  const w = useWorkspace();
  const say = useMessage();
  const [now] = useState(() => new Date());
  const years = summaryYears(work, now);
  const [chosenYear, setYear] = useState(Number(askedYear));
  const [chosenDepartment, setDepartment] = useState(askedDepartment);
  const [mine, setMine] = useState(asked);
  const [sheet, setSheet] = useState<"year" | "department" | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const year = years.includes(chosenYear) ? chosenYear : thisYear(work, now);
  const wide = work.financeScope === "company" || work.financeScope === "department";
  const personal = mine || !wide;
  const choosesDepartment = work.financeScope === "company" && !personal;
  const department = choosesDepartment ? work.departments.find(({ id }) => id === chosenDepartment) : undefined;
  const summary = moneySummary(work, w.session?.user.id ?? "", { year, personal, departmentId: department?.id ?? "" });
  const manages = hasMoneyRights(work.me.role);
  const closeSheet = () => setSheet(null);
  const openBudget = (id?: string) =>
    router.push({ pathname: "/finance/budget", params: { company: w.company, ...(id ? { id } : {}) } });

  async function reload() {
    setRefreshing(true);
    try {
      await w.refresh("finance");
    } catch {
      say({ kind: "failed", title: "The numbers did not load", detail: "Check your internet, then pull down again." });
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <PageFrame
      {...PAGE}
      subtitle={yearWords(year, work)}
      onRefresh={() => void reload()}
      refreshing={refreshing}
      testID="money-summary"
      floating={
        manages ? (
          <FloatingButton
            main={{ label: "New budget", icon: icons.add, testID: "budget-new", onPress: () => openBudget() }}
          />
        ) : undefined
      }
    >
      <View style={styles.choices}>
        {wide ? (
          <ChoiceSwitch
            label="Whose expenses"
            options={[
              { value: "all", label: work.financeScope === "company" ? "All expenses" : "My department" },
              { value: "mine", label: "Only mine" },
            ]}
            value={personal ? "mine" : "all"}
            onChange={(value) => setMine(value === "mine")}
          />
        ) : null}
        <SelectField label="Year" icon={icons.date} value={yearWords(year, work)} onPress={() => setSheet("year")} />
        {choosesDepartment ? (
          <SelectField
            label="Department"
            icon={icons.place}
            value={department?.name ?? "All departments"}
            onPress={() => setSheet("department")}
          />
        ) : null}
      </View>

      {!summary ? (
        <ScreenState
          icon={icons.failed}
          title="Totals are not available"
          detail="An amount in this year cannot be added up. Ask your finance team to look at the expenses."
        />
      ) : (
        <>
          {summary.warning ? (
            <View style={styles.around}>
              <Notice kind="red" text={summary.warning} />
            </View>
          ) : null}
          <View style={styles.tiles}>
            <Tile label="Waiting for approval" value={summary.pending} testID="summary-pending" style={styles.tile} />
            <Tile label="Approved, not paid yet" value={summary.approved} testID="summary-approved" style={styles.tile} />
            <Tile label="Paid" value={summary.paid} testID="summary-paid" style={styles.tile} />
            {summary.budget ? (
              <>
                <Tile
                  label="Budget"
                  value={summary.budget.all}
                  detail="Active and closed budgets of this year"
                  testID="summary-budget"
                  style={styles.tile}
                />
                <Tile
                  label="Left"
                  value={summary.budget.left}
                  detail="Budget without approved and paid"
                  testID="summary-left"
                  style={styles.tile}
                />
              </>
            ) : null}
          </View>

          {summary.departments.length ? (
            <>
              <SectionTitle title="By department" />
              <Bars bars={summary.departments} onPress={setDepartment} />
            </>
          ) : null}
          {department ? (
            <View style={styles.around}>
              <TextButton label="Show all departments" onPress={() => setDepartment("")} />
            </View>
          ) : null}

          <SectionTitle title="By category" />
          {summary.categories.length ? (
            <Bars bars={summary.categories} />
          ) : (
            <Text style={styles.note}>Nothing was approved or paid in this year yet.</Text>
          )}

          {summary.budget ? (
            <>
              <SectionTitle title="Budgets" />
              {summary.budgets.length ? null : <Text style={styles.note}>There is no budget for this year yet.</Text>}
              {summary.budgets.map(({ budget, used, left, over }, index) => {
                const status = budgetStatus[budget.status];
                const days = `${formatWorkDate(budget.startDate)} to ${formatWorkDate(budget.endDate)}`;
                const money = `${used} used, ${over ? `${over} over the budget` : `${left} left`}`;
                return (
                  <ListRow
                    key={budget.id}
                    first={index === 0}
                    title={budget.name}
                    second={
                      <>
                        {status ? <StatusWord of={status} withIcon /> : <Text style={styles.second}>{budget.status}</Text>}
                        <Text style={styles.second}>{days}</Text>
                        <Text style={styles.second}>{money}</Text>
                      </>
                    }
                    spokenLabel={[budget.name, status ? statusLook[status].label : budget.status, days, money].join(", ")}
                    testID="budget-row"
                    onPress={manages ? () => openBudget(budget.id) : undefined}
                  />
                );
              })}
            </>
          ) : null}
          <View style={styles.end} />
        </>
      )}

      <TaskChoiceSheet
        open={sheet === "year"}
        title="Year"
        choices={years.map((one) => {
          const { startDate, endDate } = yearDays(one, work);
          return {
            id: String(one),
            label: yearWords(one, work),
            detail: `${formatWorkDate(startDate)} to ${formatWorkDate(endDate)}`,
          };
        })}
        value={[String(year)]}
        onChange={([id]) => setYear(Number(id))}
        onClose={closeSheet}
      />
      <TaskChoiceSheet
        open={sheet === "department"}
        title="Department"
        none="All departments"
        search="Find a department"
        choices={work.departments.map(({ id, name }) => ({ id, label: name }))}
        value={department ? [department.id] : []}
        onChange={([id = ""]) => setDepartment(id)}
        onClose={closeSheet}
      />
    </PageFrame>
  );
}

const budgetStatus: Record<string, StatusName | undefined> = { draft: "draft", active: "active", closed: "closed" };

function Bars({ bars, onPress }: { bars: readonly SummaryBar[]; onPress?: (id: string) => void }) {
  const most = Math.max(1, ...bars.map(({ size }) => size));
  return (
    <View style={styles.bars}>
      {bars.map(({ id, name, size, amount }) => (
        <BarRow
          key={id}
          label={name}
          value={size}
          max={most}
          valueText={amount}
          spokenLabel={`${name}, ${amount} approved or paid`}
          onPress={onPress && (() => onPress(id))}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  choices: { paddingTop: space.lg, paddingHorizontal: space.lg, gap: space.wide },
  around: { paddingTop: space.lg, paddingHorizontal: space.lg, alignItems: "flex-start" },
  // An amount is long, so each number has a line of its own
  tiles: { paddingTop: space.lg, paddingHorizontal: space.lg, gap: space.near },
  tile: { alignSelf: "stretch", minHeight: size.row + space.block }, // 96, as on Reports: three of them have no second line
  bars: {
    paddingVertical: space.snug,
    paddingHorizontal: space.lg,
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderBottomWidth: border.line,
    borderColor: color.line,
  },
  note: { ...text.note, color: color.sub, paddingHorizontal: space.lg },
  second: { ...text.meta, color: color.sub },
  end: { height: space.xl },
});
