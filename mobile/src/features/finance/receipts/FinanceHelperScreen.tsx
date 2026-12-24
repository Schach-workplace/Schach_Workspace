// M5-T10.4: the one address of the finance helpers, /finance/assistance. The Inbox and the Finance page say in the
// address which part opens: a receipt, duplicates, a bank file or the bank lines.
import { useState } from "react";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { ScreenState } from "../../../ui/ScreenState";
import { hasMoneyRights } from "../../expenses/expenseRules";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { WorkData } from "../../shell/workspaceTypes";
import { BankMatchingScreen } from "../bank/BankMatchingScreen";
import { BankStatementScreen } from "../bank/BankStatementScreen";
import { DuplicatesScreen } from "./DuplicatesScreen";
import { ReceiptReaderScreen } from "./ReceiptReaderScreen";

export type FinanceHelperScreenProps = {
  extraction?: string;
  intake?: string;
  tool?: string; // "duplicates", "statement" or "reconciliation"
  candidate?: string;
  row?: string;
  importId?: string;
};

const TITLE: Record<string, string> = {
  duplicates: "Possible duplicates",
  statement: "Bank file",
  reconciliation: "Bank matching",
};

export function FinanceHelperScreen({ extraction, intake, tool = "", candidate, row, importId }: FinanceHelperScreenProps) {
  const w = useWorkspace();
  // The camera and the file window take the data away for a moment: the page stays with what was typed
  const live = w.work?.company.id === w.company ? w.work : null;
  const [known, setKnown] = useState<WorkData | null>(live);
  if (live && live !== known) setKnown(live);
  const work = live ?? (known?.company.id === w.company ? known : null);
  const page = { page: "/finance/assistance", title: TITLE[tool] ?? "Read a receipt" };

  if (!work)
    return (
      <PageFrame {...page}>
        <Loading label="Checking your access" />
      </PageFrame>
    );
  if (work.me.role === "viewer")
    return (
      <PageFrame {...page}>
        <ScreenState
          icon={icons.lock}
          title="You cannot open this page"
          detail="Your role has no right to finance. Ask an admin when you need it."
        />
      </PageFrame>
    );
  if (tool === "duplicates") return <DuplicatesScreen work={work} candidateId={candidate} />;
  if (tool === "statement" || tool === "reconciliation") {
    if (!hasMoneyRights(work.me.role))
      return (
        <PageFrame {...page}>
          <ScreenState
            icon={icons.lock}
            title="Only finance can open bank files"
            detail="Ask an admin when you need this right."
          />
        </PageFrame>
      );
    return tool === "statement" ? (
      <BankStatementScreen work={work} intakeId={intake} />
    ) : (
      <BankMatchingScreen work={work} importId={importId} rowId={row} />
    );
  }
  return <ReceiptReaderScreen work={work} jobId={extraction} intakeId={intake} />;
}
