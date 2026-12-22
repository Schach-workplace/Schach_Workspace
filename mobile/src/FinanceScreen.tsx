import FinanceExport from "./FinanceExport";
import FilteredLedgerExport from "./FilteredLedgerExport";
import { filterLedger } from "./ledgerFilters";
import { useState, type ReactNode } from "react";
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
import { companyDate, formatWorkDate } from "./workDates";
import { Choice, DropdownOptions } from "./InlinePicker";
import FinanceOverview from "./FinanceOverview";
import FinanceHistory from "./FinanceHistory";
import { fiscalYearStart } from "../../shared/finance/summary";

const expenseStatus = {
  draft: "Draft",
  submitted: "Awaiting approval",
  approved: "Approved · unpaid",
  paid: "Paid",
  rejected: "Rejected",
  void: "Void",
} as const;
export default function FinanceScreen({ headerSupplement }: { headerSupplement?: ReactNode } = {}) {
  const w = useWorkspace();
  return <FinanceView key={JSON.stringify([w.company, w.session?.user.id, w.policyEpoch])}
    headerSupplement={headerSupplement} />;
}

function FinanceView({ headerSupplement }: { headerSupplement?: ReactNode }) {
  const w = useWorkspace();
  const [exporting, setExporting] = useState(false);
  const [exportingLedger, setExportingLedger] = useState(false);
  const [create, setCreate] = useState(false);
  const [status, setStatus] = useState("all");
  const [manage, setManage] = useState(false);
  const [year, setYear] = useState("");
  const [department, setDepartment] = useState("");
  const [category, setCategory] = useState("");
  const [project, setProject] = useState("");
  const [creator, setCreator] = useState("");
  const [perspective, setPerspective] = useState("");
  const [history, setHistory] = useState(false);
  const [overview, setOverview] = useState(false);
  const [expanded, setExpanded] = useState("");
  const [search, setSearch] = useState("");
  const [tools, setTools] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const ready = w.foreground && !!w.work;
  const allowed = ready && w.work?.me.role !== "viewer" && w.work?.financeScope !== "none";
  const personal = perspective === "personal" || w.work?.financeScope === "personal";
  const effectiveDepartment = !personal && w.work?.financeScope === "department"
    ? w.work.me.departmentId : department;
  const fiscalMonth = w.work?.company?.fiscalYearStartMonth ?? 4;
  const expenses = w.work?.expenses ?? [];
  const viewExpenses = personal ? expenses.filter(({ createdBy }) => createdBy === w.session?.user.id) : expenses;
  const currentYear = fiscalYearStart(companyDate(new Date(), w.work?.company.timezone ?? "UTC"), fiscalMonth);
  const fiscalYear = (date: string) => {
    const [year, month] = (date || "").split("-").map(Number);
    return year ? String(month < fiscalMonth ? year - 1 : year) : "";
  };
  const years = Array.from(
    new Set([
      String(currentYear),
      ...expenses.map((e) => fiscalYear(e.expenseDate)),
      ...(w.work?.budgets ?? []).map((budget) => fiscalYear(budget.startDate)),
    ].filter(Boolean)),
  )
    .sort()
    .reverse();
  const userId = w.session?.user.id ?? "";
  const ledgerFilters = {
    personal, status, year, department: effectiveDepartment, category, project, creator, search,
  };
  const rows = filterLedger(expenses, ledgerFilters, userId, fiscalMonth);
  const manageAllowed = !!allowed && canManageFinance(w.work?.me.role ?? "");
  const activeFilters = [year, department, category, project, creator].filter(Boolean).length;
  const projectIds = new Set(expenses.map(e => e.projectId));
  const creatorIds = new Set(expenses.map(e => e.createdBy));
  const projects = (w.work?.projects ?? [])
    .filter(({ id }) => projectIds.has(id))
    .map(({ id, name }) => ({ id, label: name }));
  const creators = (w.work?.people ?? [])
    .filter(({ id }) => creatorIds.has(id))
    .map(({ id, name }) => ({ id, label: name }));
  function choose(label: string, value: string, options: { id: string; label: string }[], set: (id: string) => void) {
    return (
      <Choice label={label} value={options.find(({ id }) => id === value)?.label ?? "Current selection"}
        disabled={false} expanded={expanded === label}
        onPress={() => setExpanded(expanded === label ? "" : label)}>
        {expanded === label && (
          <DropdownOptions label={label} options={options} initial={[value]}
            searchable={options.length > 8} multiple={false} disabled={false}
            onSelect={([id]) => { set(id); setExpanded(""); }} />
        )}
      </Choice>
    );
  }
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
                  title="Finance"
                  action={
                    <Action
                      title="New expense"
                      primary
                      onPress={() => setCreate(true)}
                    />
                  }
                />
                {headerSupplement}
                <Text style={mobileUI.filterLabel}>Search expenses</Text>
                <TextInput
                  accessibilityLabel="Search expenses"
                  autoCorrect={false}
                  returnKeyType="search"
                  placeholder="Title, code, vendor or invoice"
                  value={search}
                  onChangeText={setSearch}
                  style={[ui.input, { marginTop: 0 }]}
                />
                <Box style={ui.row}>
                  <Action title={status === "all" ? "Expense status" : expenseStatus[status as keyof typeof expenseStatus]}
                    expanded={statusOpen} selected={status !== "all"} onPress={() => setStatusOpen(!statusOpen)} />
                  <Action title="Finance tools" expanded={tools} selected={tools} onPress={() => setTools(!tools)} />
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
                </Box>
                {statusOpen && (
                  <FilterBar
                    label="Expense status"
                    value={status}
                    options={[
                      { value: "all", label: "All expenses" },
                      ...Object.entries(expenseStatus).map(([value, label]) => ({ value, label })),
                    ]}
                    onChange={(value) => { setStatus(value); setStatusOpen(false); }}
                  />
                )}
                {w.work?.financeScope !== "personal" && <FilterBar label="Expense view" value={perspective} onChange={(value) => {
                  setPerspective(value);
                  setCreator("");
                  setDepartment("");
                }} options={[
                  { value: "", label: w.work?.financeScope === "department" ? "Department expenses" : "All visible expenses" },
                  { value: "personal", label: "My claims" },
                ]} />}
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
                    {w.work?.financeScope !== "department" && <FilterBar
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
                    />}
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
                    {projects.length > 0 && choose("Expense project", project,
                      [{ id: "", label: "All projects" }, ...projects], setProject)}
                    {!personal && creators.length > 0 && choose("Expense creator", creator,
                      [{ id: "", label: "All creators" }, ...creators], setCreator)}
                    {!!activeFilters && (
                      <Action
                        title="Clear additional filters"
                        onPress={() => {
                          setYear("");
                          setDepartment("");
                          setCategory("");
                          setProject("");
                          setCreator("");
                          setExpanded("");
                        }}
                      />
                    )}
                  </Box>
                )}
                {tools && (
                  <Surface>
                    <Box style={ui.row}>
                      <Action title={overview ? "Hide financial year summary" : "Financial year summary"}
                        expanded={overview} onPress={() => setOverview((value) => !value)} />
                      <Action title="Finance history" onPress={() => setHistory(true)} />
                    </Box>
                    {overview && w.work && (
                      <FinanceOverview work={w.work} expenses={viewExpenses} year={year ? Number(year) : currentYear}
                        department={effectiveDepartment} personal={personal} onDepartment={setDepartment} />
                    )}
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
                      <Action
                        title="Export detailed ledger CSV"
                        disabled={!rows.length}
                        onPress={() => setExportingLedger(true)}
                      />
                    </Box>
                  </Surface>
                )}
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
                reference={e.code}
                statusTone={e.status === "paid" ? "success" : e.status === "submitted" ? "warning" : e.status === "rejected" ? "error" : "neutral"}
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
      {exportingLedger && allowed && w.work && (
        <FilteredLedgerExport
          key={JSON.stringify(ledgerFilters)}
          work={w.work}
          rows={rows}
          filters={ledgerFilters}
          userId={userId}
          onClose={() => setExportingLedger(false)}
        />
      )}
      {history && allowed && (
        <FinanceHistory key={`${personal}:${effectiveDepartment}`}
          department={effectiveDepartment} personal={personal} onClose={() => setHistory(false)} />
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
