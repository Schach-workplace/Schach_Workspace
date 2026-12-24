// No drawing: follows TaskToolsSheet
// M5-T07.3: the three dots of Finance: every other page about money, and only the rows that this person may use.
import { router } from "expo-router";
import { icons, type AppIcon } from "../../ui/icons";
import { MenuRow } from "../../ui/MenuRow";
import { Sheet } from "../../ui/Sheet";

/** What the page shows now goes along, so that the next page starts with the same view. */
export type FinanceView = { year: string; department: string; personal: boolean };

export type FinanceToolsSheetProps = {
  open: boolean;
  onClose: () => void;
  company: string;
  view: FinanceView;
  manages: boolean; // founder, CEO, admin and finance
};

type Tool = { icon: AppIcon; label: string; detail: string; testID: string; onPress: () => void };

export function FinanceToolsSheet({ open, onClose, company, view, manages }: FinanceToolsSheetProps) {
  const department = view.department ? { department: view.department } : {};
  const personal = view.personal ? { view: "personal" } : {};
  const helper = (tool?: string) =>
    router.push({ pathname: "/finance/assistance", params: { company, ...(tool ? { tool } : {}) } });

  const tools: (Tool | false)[] = [
    {
      icon: icons.reports,
      label: "Money summary",
      detail: manages ? "One year in numbers, and the budgets" : "One year in numbers",
      testID: "finance-tool-summary",
      onPress: () => openSummary(company, view),
    },
    {
      icon: icons.history,
      label: "What happened",
      detail: "Who changed what",
      testID: "finance-tool-history",
      onPress: () => router.push({ pathname: "/finance/history", params: { company, ...department, ...personal } }),
    },
    manages && {
      icon: icons.tag,
      label: "Categories",
      detail: "Add one, or change one",
      testID: "finance-tool-categories",
      onPress: () => router.push({ pathname: "/finance/categories", params: { company } }),
    },
    {
      icon: icons.photo,
      label: "Read a receipt",
      detail: "Takes the amount, the vendor and the date out of it",
      testID: "finance-tool-receipt",
      onPress: () => helper(),
    },
    {
      icon: icons.copy,
      label: "Possible duplicates",
      detail: "Expenses that may be the same",
      testID: "finance-tool-duplicates",
      onPress: () => helper("duplicates"),
    },
    manages && {
      icon: icons.sheetFile,
      label: "Bank statement",
      detail: "Add a bank file",
      testID: "finance-tool-statement",
      onPress: () => helper("statement"),
    },
    manages && {
      icon: icons.finance,
      label: "Bank matching",
      detail: "Find the expense for each bank line",
      testID: "finance-tool-matching",
      onPress: () => helper("reconciliation"),
    },
  ];

  return (
    <Sheet open={open} title="More for finance" onClose={onClose}>
      {tools.map((tool) =>
        tool ? (
          <MenuRow
            key={tool.testID}
            {...tool}
            onPress={() => {
              onClose();
              tool.onPress();
            }}
          />
        ) : null,
      )}
    </Sheet>
  );
}

/** Also behind "See summary" on the page. */
export function openSummary(company: string, { year, department, personal }: FinanceView) {
  router.push({
    pathname: "/finance/summary",
    params: {
      company,
      ...(year ? { year } : {}),
      ...(department ? { department } : {}),
      ...(personal ? { view: "personal" } : {}),
    },
  });
}
