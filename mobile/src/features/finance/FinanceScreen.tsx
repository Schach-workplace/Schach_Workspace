// No drawing: follows Tasks
// M5-T07.2 (G-FIN-C17): Finance behind More: find an expense, see what waits, start a new one.
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View, type ListRenderItemInfo } from "react-native";
import { formatExactMoney } from "../../../../shared/finance/money";
import { client } from "../../client";
import { Card } from "../../ui/Card";
import { FilterChip } from "../../ui/FilterChip";
import { FloatingButton, FLOATING_SPACE } from "../../ui/FloatingButton";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { ScreenState } from "../../ui/ScreenState";
import { SearchField } from "../../ui/SearchField";
import { StatusBox, statusLook } from "../../ui/StatusBox";
import { StatusWord } from "../../ui/StatusWord";
import { TextButton } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import { formatWorkDate } from "../../workDates";
import { canWriteExpense, hasMoneyRights } from "../expenses/expenseRules";
import { expenseStatusName } from "../expenses/expenseWords";
import { notSentMessage } from "../shell/keepForm";
import { NeedsInternet } from "../shell/NeedsInternet";
import { isOffline, PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { NativeExpense, WorkData } from "../shell/workspaceTypes";
import { FinanceFiltersSheet } from "./FinanceFiltersSheet";
import { FinanceToolsSheet, openSummary } from "./FinanceToolsSheet";
import { ExportExpensesSheet } from "./summary/ExportExpensesSheet";
import {
  expenseChoices,
  hiddenFilterCount,
  isFiltered,
  mayOpenFinance,
  quickFilters,
  useExpenseList,
  waitingForApproval,
  withScope,
} from "./useExpenseList";

// Another company, person or right: the filters of before go away
export function FinanceScreen() {
  const w = useWorkspace();
  return <FinancePage key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`} />;
}

const PAGE = { page: "/finance", title: "Finance", offlineTitle: "Finance needs internet" };
const keyOf = ({ id }: NativeExpense) => id;

function FinancePage() {
  const w = useWorkspace();
  const { company } = w;
  const live = w.foreground && w.work?.company.id === company ? w.work : null;
  const userId = w.session?.user.id ?? "";
  // The filters stay here, also while the data is away for a moment
  const list = useExpenseList(live, userId);
  const { strip } = useConnection();
  const say = useMessage();
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function refresh() {
    const generation = client.generation;
    setRefreshing(true);
    try {
      await w.refresh("finance");
    } catch (error) {
      if (alive.current && generation === client.generation)
        say(notSentMessage(error, { title: "Expenses not updated", tryAgain: () => void refresh() }));
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }

  if (!live)
    return (
      <PageFrame {...PAGE}>
        {isOffline(strip) && !strip?.server ? (
          <NeedsInternet title={PAGE.offlineTitle} onRetry={() => void refresh()} />
        ) : w.error ? (
          <ScreenState
            icon={icons.failed}
            title="We could not load the expenses"
            detail="Check your internet, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: () => void refresh() }}
          />
        ) : (
          <Loading label="Loading the expenses" />
        )}
      </PageFrame>
    );
  if (!mayOpenFinance(live))
    return (
      <PageFrame {...PAGE}>
        <ScreenState
          icon={icons.lock}
          title="You cannot open Finance"
          detail="Your role has no right to it. Ask an admin when you need it."
        />
      </PageFrame>
    );
  return <ExpenseList work={live} userId={userId} list={list} refreshing={refreshing} onRefresh={() => void refresh()} />;
}

type ExpenseListProps = {
  work: WorkData;
  userId: string;
  list: ReturnType<typeof useExpenseList>;
  refreshing: boolean;
  onRefresh: () => void;
};

function ExpenseList({ work, userId, list, refreshing, onRefresh }: ExpenseListProps) {
  const { company } = useWorkspace();
  const [sheet, setSheet] = useState<"filters" | "tools" | "share" | null>(null);
  const [now] = useState(() => new Date());
  const { filters, rows, change, clear } = list;
  const scoped = withScope(filters, work);
  const waiting = waitingForApproval(work, userId, scoped.personal);
  const quick = quickFilters(work);
  const more = hiddenFilterCount(filters, quick);
  const canCreate = canWriteExpense({ role: work.me.role, financeScope: work.financeScope });
  const view = { year: filters.year, department: scoped.personal ? "" : scoped.department, personal: scoped.personal };

  const close = () => setSheet(null);
  const newExpense = () => router.push({ pathname: "/expense/new", params: { company } });
  const toggleStatus = (status: string) => change({ status: filters.status === status ? "all" : status });
  const place = scoped.personal
    ? "Only my expenses"
    : work.financeScope === "department"
      ? (work.departments.find(({ id }) => id === work.me.departmentId)?.name ?? "My department")
      : work.company.name;

  const renderItem = ({ item, index }: ListRenderItemInfo<NativeExpense>) => (
    <ExpenseRow
      expense={item}
      first={index === 0}
      onPress={() => router.push({ pathname: "/expense/[id]", params: { id: item.id, company } })}
    />
  );

  return (
    <PageFrame
      {...PAGE}
      subtitle={place}
      scroll={false}
      actions={[
        { icon: icons.share, label: "Share expenses", testID: "finance-share", onPress: () => setSheet("share") },
        { icon: icons.moreActions, label: "More for finance", testID: "finance-more", onPress: () => setSheet("tools") },
      ]}
      floating={
        canCreate ? (
          <FloatingButton
            main={{ label: "New expense", icon: icons.add, onPress: newExpense, testID: "finance-new-expense" }}
          />
        ) : undefined
      }
    >
      <FlatList
        testID="finance-list"
        data={rows}
        keyExtractor={keyOf}
        renderItem={renderItem}
        initialNumToRender={12}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.list, canCreate && styles.underButton]}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={color.sub} colors={[color.ink]} />
        }
        ListHeaderComponent={
          <View style={styles.head}>
            {work.expenses.length ? (
              <Card testID="finance-waiting">
                <View>
                  <Text style={styles.waitingLabel}>Waiting for approval</Text>
                  {waiting.amount ? <Text style={styles.waitingAmount}>{waiting.amount}</Text> : null}
                  <Text style={styles.waitingLabel}>{counted(waiting.count)}</Text>
                </View>
                <TextButton
                  label="See summary"
                  testID="finance-summary"
                  style={styles.summary}
                  onPress={() => openSummary(company, view)}
                />
              </Card>
            ) : null}
            <SearchField
              label="Search expenses"
              placeholder="Title, vendor, code or invoice"
              value={filters.search}
              onChange={(search) => change({ search })}
            />
            <View style={styles.chips}>
              {quick.toApprove ? (
                <FilterChip
                  label="To approve"
                  on={filters.status === "submitted"}
                  testID="finance-to-approve"
                  onPress={() => toggleStatus("submitted")}
                />
              ) : null}
              {quick.toPay ? (
                <FilterChip
                  label="To pay"
                  on={filters.status === "approved"}
                  testID="finance-to-pay"
                  onPress={() => toggleStatus("approved")}
                />
              ) : null}
              {quick.mine ? (
                <FilterChip
                  label="Mine"
                  on={filters.personal}
                  testID="finance-mine"
                  onPress={() => change({ personal: !filters.personal })}
                />
              ) : null}
              <FilterChip
                label={more ? `Filters ${more}` : "Filters"}
                spokenLabel={more ? `Filters, ${more} set` : "Filters"}
                icon={icons.filters}
                testID="finance-filters"
                onPress={() => setSheet("filters")}
              />
            </View>
          </View>
        }
        ListFooterComponent={
          rows.length ? (
            <Text testID="finance-count" accessibilityLiveRegion="polite" style={styles.count}>
              {counted(rows.length)}
            </Text>
          ) : undefined
        }
        ListEmptyComponent={
          work.expenses.length || isFiltered(filters) ? (
            <ScreenState
              icon={icons.filters}
              title="Nothing found"
              detail="No expense matches your search and filters."
              action={{ label: "Clear filters", icon: icons.close, onPress: clear }}
            />
          ) : (
            <ScreenState
              icon={icons.expense}
              title="No expenses yet"
              detail="Write down what was bought, and send it for approval."
              action={canCreate ? { label: "New expense", icon: icons.add, onPress: newExpense } : undefined}
            />
          )
        }
      />
      <FinanceFiltersSheet
        open={sheet === "filters"}
        onClose={close}
        filters={filters}
        choices={expenseChoices(work, scoped.personal, now)}
        count={rows.length}
        me={work.me.id}
        onChange={change}
        onClear={clear}
      />
      <FinanceToolsSheet
        open={sheet === "tools"}
        onClose={close}
        company={company}
        view={view}
        manages={hasMoneyRights(work.me.role)}
      />
      <ExportExpensesSheet open={sheet === "share"} onClose={close} rows={rows} filters={scoped} />
    </PageFrame>
  );
}

const counted = (count: number) => (count === 1 ? "1 expense" : `${count} expenses`);

type ExpenseRowProps = { expense: NativeExpense; first: boolean; onPress: () => void };

function ExpenseRow({ expense, first, onPress }: ExpenseRowProps) {
  const { large } = useTextSize();
  const status = expenseStatusName(expense.status);
  const word = status ? statusLook[status].label : expense.status.replaceAll("_", " ");
  const day = expense.expenseDate ? formatWorkDate(expense.expenseDate) : "";
  const amount = <Text style={styles.amount}>{formatExactMoney(expense.amountMinor, expense.currency)}</Text>;
  return (
    <ListRow
      first={first}
      title={expense.title}
      lead={status ? <StatusBox of={status} /> : <IconBox icon={icons.expense} />}
      second={
        <>
          {status ? <StatusWord of={status} /> : <Text style={styles.second}>{word}</Text>}
          {expense.vendor ? <Text style={styles.second}>{expense.vendor}</Text> : null}
          {day ? <Text style={styles.second}>{day}</Text> : null}
          {large ? amount : null}
        </>
      }
      // Large words leave no room beside them
      trail={large ? undefined : amount}
      spokenLabel={[
        expense.title,
        word,
        formatExactMoney(expense.amountMinor, expense.currency),
        expense.vendor,
        day,
        expense.code,
      ]
        .filter(Boolean)
        .join(", ")}
      testID="finance-expense"
      onPress={onPress}
    />
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1 }, // an empty state can stand in the middle
  underButton: { paddingBottom: FLOATING_SPACE },
  head: { paddingVertical: space.wide, paddingHorizontal: space.lg, gap: space.wide },
  waitingLabel: { ...text.note, color: color.sub },
  waitingAmount: { ...text.reportNumber, color: color.ink },
  summary: { alignSelf: "flex-start" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  second: { ...text.meta, color: color.sub },
  amount: { ...text.rowTitleHeavy, color: color.ink },
  count: { ...text.meta, color: color.sub, padding: space.lg, textAlign: "center" },
});
