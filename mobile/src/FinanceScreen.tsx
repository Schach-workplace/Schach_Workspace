import FinanceExport from "./FinanceExport";
import { useState } from "react";
import { FlatList } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { router } from "expo-router";
import { Page, useWorkspace } from "./Workspace";
import {
  ScreenHeading,
  FilterBar,
  RecordCard,
  EmptyState,
  SectionHeading,
  Surface,
  mobileUI,
} from "./MobileUI";
import { Action, ui } from "./ConnectUI";
import FinanceDraftForm from "./FinanceDraftForm";
import FinanceManagement, { canManageFinance } from "./FinanceManagement";
import { formatExactMoney } from "../../shared/finance/money";
import { copy as copyStyle } from "./copy";
import { formatWorkDate } from "./workDates";

const expenseStatus = {
  draft: "Draft",
  submitted: "Awaiting approval",
  approved: "Approved · unpaid",
  paid: "Paid",
  rejected: "Rejected",
  void: "Void",
} as const;
export default function FinanceScreen() {
  const w = useWorkspace();
  const [exporting, setExporting] = useState(false);
  const [create, setCreate] = useState(false);
  const [status, setStatus] = useState("all");
  const [manage, setManage] = useState(false);
  const [year, setYear] = useState("");
  const [department, setDepartment] = useState("");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const ready = w.foreground && !!w.work;
  const allowed = ready && w.work?.me.role !== "viewer";
  const fiscalMonth = w.work?.company?.fiscalYearStartMonth ?? 4;
  const expenses = w.work?.expenses ?? [];
  const fiscalYear = (date: string) => {
    const [year, month] = (date || "").split("-").map(Number);
    return year ? String(month < fiscalMonth ? year - 1 : year) : "";
  };
  const years = Array.from(
    new Set(expenses.map((e) => fiscalYear(e.expenseDate)).filter(Boolean)),
  )
    .sort()
    .reverse();
  const term = search.trim().toLowerCase();
  const rows = expenses.filter(
    (e) =>
      (status === "all" || e.status === status) &&
      (!year || fiscalYear(e.expenseDate) === year) &&
      (!department || e.departmentId === department) &&
      (!category || e.categoryId === category) &&
      (!term ||
        [e.title, e.vendor, e.invoiceNumber].some((value) =>
          value?.toLowerCase().includes(term),
        )),
  );
  const manageAllowed = !!allowed && canManageFinance(w.work?.me.role ?? "");
  const activeFilters = [year, department, category].filter(Boolean).length;
  return (
    <Page scroll={false} safeBottom>
      {!allowed ? (
        <Box>
          <ScreenHeading title="Finance" />
          {ready ? (
            <EmptyState
              title="Finance access unavailable"
              description="Your current role cannot access finance."
            />
          ) : (
            <Text style={ui.subtitle} accessibilityRole="progressbar">
              Checking current finance access…
            </Text>
          )}
        </Box>
      ) : (
        <>
          <FlatList
            data={rows}
            keyExtractor={(e) => e.id}
            contentContainerStyle={mobileUI.listContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
            ListHeaderComponent={
              <Box style={copyStyle.stack}>
                <ScreenHeading
                  title="Budgets & expenses"
                  description="Track expenses from draft to payment."
                  action={
                    <Action
                      title="New expense"
                      primary
                      onPress={() => setCreate(true)}
                    />
                  }
                />
                <Text style={mobileUI.filterLabel}>Search expenses</Text>
                <TextInput
                  accessibilityLabel="Search expenses"
                  autoCorrect={false}
                  returnKeyType="search"
                  placeholder="Title, vendor or invoice"
                  value={search}
                  onChangeText={setSearch}
                  style={[ui.input, { marginTop: 0 }]}
                />
                <FilterBar
                  label="Expense status"
                  value={status}
                  options={[
                    { value: "all", label: "All expenses" },
                    ...Object.entries(expenseStatus).map(([value, label]) => ({ value, label })),
                  ]}
                  onChange={setStatus}
                />
                <Action
                  title={
                    showFilters
                      ? "Hide additional filters"
                      : activeFilters
                        ? `Additional filters (${activeFilters} active)`
                        : "Additional filters"
                  }
                  expanded={showFilters}
                  onPress={() => setShowFilters((value) => !value)}
                />
                {showFilters && (
                  <Box style={copyStyle.stack}>
                    <FilterBar
                      label="Financial year"
                      value={year}
                      onChange={setYear}
                      options={[
                        { value: "", label: "All years" },
                        ...years.map((value) => ({
                          value,
                          label:
                            fiscalMonth === 1
                              ? `FY ${value}`
                              : `FY ${value}–${String(Number(value) + 1).slice(-2)}`,
                        })),
                      ]}
                    />
                    <FilterBar
                      label="Department"
                      value={department}
                      onChange={setDepartment}
                      options={[
                        { value: "", label: "All departments" },
                        ...(w.work?.departments ?? []).map((d) => ({
                          value: d.id,
                          label: d.name,
                        })),
                      ]}
                    />
                    <FilterBar
                      label="Category"
                      value={category}
                      onChange={setCategory}
                      options={[
                        { value: "", label: "All categories" },
                        ...(w.work?.expenseCategories ?? []).map((c) => ({
                          value: c.id,
                          label: c.name,
                        })),
                      ]}
                    />
                    {!!activeFilters && (
                      <Action
                        title="Clear additional filters"
                        onPress={() => {
                          setYear("");
                          setDepartment("");
                          setCategory("");
                        }}
                      />
                    )}
                  </Box>
                )}
                <Surface>
                  <SectionHeading title="Finance tools" />
                  <Box style={ui.row}>
                    {manageAllowed && (
                      <Action
                        title="Manage budgets and categories"
                        onPress={() => setManage(true)}
                      />
                    )}
                    <Action
                      title="Receipt extraction, duplicates and statements"
                      onPress={() =>
                        router.push({
                          pathname: "/finance/assistance",
                          params: { company: w.company },
                        })
                      }
                    />
                    <Action
                      title="Export reviewed expense CSV"
                      disabled={!rows.length}
                      onPress={() => setExporting(true)}
                    />
                  </Box>
                </Surface>
                <SectionHeading title="Expenses" />
                <Text
                  style={mobileUI.secondary}
                  accessibilityLiveRegion="polite"
                >
                  {rows.length} matching authorized expenses
                </Text>
              </Box>
            }
            ListEmptyComponent={
              <EmptyState
                title="No expenses in this view"
                description={
                  expenses.length
                    ? "Change your search or filters to see other expenses."
                    : "Create an expense draft to start tracking an expense."
                }
              />
            }
            renderItem={({ item: e }) => (
              <RecordCard
                title={e.title}
                label={"Inspect " + e.title}
                status={expenseStatus[e.status as keyof typeof expenseStatus] ?? e.status}
                detail={[e.vendor, e.expenseDate && formatWorkDate(e.expenseDate), e.invoiceNumber]
                  .filter(Boolean)
                  .join(" · ")}
                trailing={formatExactMoney(e.amountMinor, e.currency)}
                onPress={() =>
                  router.push({
                    pathname: "/expense/[id]",
                    params: { id: e.id, company: w.company },
                  })
                }
              />
            )}
          />
        </>
      )}
      {exporting && ready && allowed && (
        <FinanceExport
          key={w.company + ":" + w.session?.user.id + ":" + w.policyEpoch}
          expenses={rows}
          onClose={() => setExporting(false)}
        />
      )}
      {manage && manageAllowed && (
        <FinanceManagement onClose={() => setManage(false)} />
      )}
      {create && ready && allowed && (
        <FinanceDraftForm
          onClose={() => setCreate(false)}
          onCreated={(id) => {
            setCreate(false);
            router.push({
              pathname: "/expense/[id]",
              params: { id, company: w.company },
            });
          }}
        />
      )}
    </Page>
  );
}
