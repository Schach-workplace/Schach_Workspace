import { Box, Text } from "./GluestackUI";
import { Action } from "./ConnectUI";
import { SectionHeading, StatusNotice, Surface, mobileUI } from "./MobileUI";
import { budgetUsage, financeSummary, fiscalYearRange } from "../../shared/finance/summary";
import { formatExactMoney } from "../../shared/finance/money";
import { formatWorkDate } from "./workDates";
import type { NativeExpense, WorkData } from "./Workspace";

export default function FinanceOverview({ work, expenses, year, department, onDepartment, personal }: {
  work: WorkData;
  expenses: NativeExpense[];
  year: number;
  department: string;
  onDepartment: (id: string) => void;
  personal: boolean;
}) {
  const { startDate, endDate } = fiscalYearRange(year, work.company.fiscalYearStartMonth ?? 4);
  const currency = work.company.currency ?? "INR";
  const entitled = work.financeScope === "company" || work.financeScope === "department";
  const source = {
    financeScope: personal ? "personal" as const : work.financeScope ?? "personal" as const,
    company: work.company,
    me: work.me,
    expenses,
    budgets: personal || !entitled ? [] : work.budgets,
  };
  const money = (minor: number | string) => formatExactMoney(minor, currency);
  function readOverview() {
    const totals = financeSummary(source, startDate, endDate, department);
    const categoryNames = new Map(work.expenseCategories.map(({ id, name }) => [id, name]));
    const spending = new Map<string, bigint>();
    for (const expense of expenses) {
      if (expense.currency !== currency || expense.expenseDate < startDate || expense.expenseDate > endDate ||
          (department && expense.departmentId !== department) ||
          !["approved", "paid"].includes(expense.status) || !Number.isSafeInteger(expense.amountMinor)) continue;
      const id = expense.categoryId ?? "";
      spending.set(id, (spending.get(id) ?? 0n) + BigInt(expense.amountMinor));
    }
    const categories = [...spending].sort((a, b) => a[1] === b[1] ? 0 : a[1] > b[1] ? -1 : 1);
    const budgets = (source.budgets ?? []).filter((budget) => budget.startDate >= startDate &&
      budget.endDate <= endDate && (!department || budget.departmentId === department));
    return {
      totals,
      categories: categories.map(([id, minor]) => ({
        id, label: categoryNames.get(id) ?? "Other category", amount: money(String(minor)),
      })),
      departments: source.financeScope === "company" ? work.departments.map(({ id, name }) => ({
        id, title: name + " · " + money(financeSummary(source, startDate, endDate, id).usedMinor) + " committed",
      })) : [],
      budgets: budgets.map((budget) => {
        const usage = budgetUsage(budget, expenses);
        return { ...budget,
          used: formatExactMoney(usage.usedMinor, budget.currency),
          remaining: formatExactMoney(usage.availableMinor, budget.currency),
        };
      }),
    };
  }
  let overview;
  try {
    overview = readOverview();
  } catch {
    return <StatusNotice tone="error">Financial totals are unavailable for these records.</StatusNotice>;
  }
  const { totals, categories, budgets, departments } = overview;
  return (
    <Box>
      <Surface>
        <SectionHeading title={`Financial year ${year}`}
          description={`${formatWorkDate(startDate)} to ${formatWorkDate(endDate)}. ${personal ? "My claims" : "Authorized expenses"}.`} />
        <Text style={mobileUI.secondary}>Awaiting approval {money(totals.pendingMinor)}</Text>
        <Text style={mobileUI.secondary}>Approved and unpaid {money(totals.approvedMinor)}</Text>
        <Text style={mobileUI.secondary}>Paid {money(totals.paidMinor)}</Text>
        {entitled && !personal && (
          <>
            <Text style={mobileUI.secondary}>Allocated {money(totals.allocatedMinor)}</Text>
            <Text style={mobileUI.secondary}>Available {money(totals.availableMinor)}</Text>
          </>
        )}
      </Surface>
      {source.financeScope === "company" && (
        <Surface>
          <SectionHeading title="Department totals" description="Choose a department to filter this summary and the expense list." />
          {!!department && <Action title="Show all departments" onPress={() => onDepartment("")} />}
          {departments.map(({ id, title }) => (
            <Action key={id} title={title} selected={id === department} onPress={() => onDepartment(id)} />
          ))}
        </Surface>
      )}
      <Surface>
        <SectionHeading title="Spending by category" description="Approved and paid expenses for this financial year." />
        {categories.length ? categories.map(({ id, label, amount }) => (
          <Text key={id} style={mobileUI.secondary}>{label} · {amount}</Text>
        )) : <Text style={mobileUI.secondary}>No approved or paid expenses for this view.</Text>}
      </Surface>
      {budgets.length > 0 && (
        <Surface>
          <SectionHeading title="Budget periods" />
          {budgets.map((budget) => (
              <Box key={budget.id} style={mobileUI.record}>
                <Box style={{ flex: 1 }}>
                  <Text style={mobileUI.recordTitle}>{budget.name}</Text>
                  <Text style={mobileUI.secondary}>
                    {formatWorkDate(budget.startDate)} to {formatWorkDate(budget.endDate)} · {budget.status}
                  </Text>
                  <Text style={mobileUI.secondary}>
                    Used {budget.used} · Remaining {budget.remaining}
                  </Text>
                </Box>
              </Box>
          ))}
        </Surface>
      )}
    </Box>
  );
}
