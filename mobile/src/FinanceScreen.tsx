import FinanceExport from "./FinanceExport";
import { useState } from "react";
import { FlatList, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Page, useWorkspace } from "./Workspace";
import {
  ScreenHeading,
  FilterBar,
  RecordCard,
  EmptyState,
  mobileUI,
} from "./MobileUI";
import { Action, ui } from "./ConnectUI";
import FinanceDraftForm from "./FinanceDraftForm";
import FinanceManagement, { canManageFinance } from "./FinanceManagement";
import { formatExactMoney } from "../../shared/finance/money";
import { copy as copyStyle } from "./copy";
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
  return (
    <Page scroll={false} safeBottom>
      {!allowed ? (
        <Text style={copyStyle.text}>
          {ready
            ? "Your current role cannot access finance."
            : "Checking current finance access…"}
        </Text>
      ) : (
        <>
          <FlatList
            data={rows}
            keyExtractor={(e) => e.id}
            contentContainerStyle={mobileUI.listContent}
            ListHeaderComponent={
              <View style={copyStyle.stack}>
                <ScreenHeading
                  title="Finance"
                  description="Track expenses from draft to payment."
                  action={
                    <Action
                      title="Create expense draft"
                      primary
                      onPress={() => setCreate(true)}
                    />
                  }
                />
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
                <TextInput
                  accessibilityLabel="Search expenses"
                  placeholder="Search title, vendor or invoice"
                  value={search}
                  onChangeText={setSearch}
                  style={ui.input}
                />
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
                <FilterBar
                  label="Expense status"
                  value={status}
                  options={[
                    "all",
                    "draft",
                    "submitted",
                    "approved",
                    "paid",
                    "rejected",
                    "void",
                  ].map((s) => ({
                    value: s,
                    label: s === "all" ? "All expenses" : s,
                  }))}
                  onChange={setStatus}
                />
                <Action
                  title="Export reviewed expense CSV"
                  disabled={!rows.length}
                  onPress={() => setExporting(true)}
                />
                <Text style={mobileUI.secondary}>
                  {rows.length} matching authorized expenses
                </Text>
              </View>
            }
            ListEmptyComponent={
              <EmptyState
                title="No expenses in this view"
                description="Choose another status, or create a draft for a new expense."
              />
            }
            renderItem={({ item: e }) => (
              <RecordCard
                title={e.title}
                label={"Inspect " + e.title}
                status={e.status}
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
