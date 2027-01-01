// The report in a sheet of its own: for a person and for an AI answer. A message has it inside its own sheet.
import { Sheet } from "../../ui/Sheet";
import { ReportButtons, ReportFields } from "./ReportFields";
import { useReport, type ReportTarget } from "./report";

export type ReportSheetProps = {
  open: boolean;
  company: string;
  target: ReportTarget;
  title: string; // "Report Meera Joshi"
  intro: string;
  onClose: () => void;
};

export function ReportSheet({ open, ...sheet }: ReportSheetProps) {
  // Opened again it is empty. What was written is gone with the close
  return <OpenReport key={String(open)} open={open} {...sheet} />;
}

function OpenReport({ open, company, target, title, intro, onClose }: ReportSheetProps) {
  const report = useReport(company, target, onClose);
  return (
    <Sheet
      open={open}
      title={title}
      onClose={onClose}
      busy={report.busy}
      error={report.error || undefined}
      actions={<ReportButtons report={report} onBack={onClose} />}
    >
      <ReportFields report={report} intro={intro} />
    </Sheet>
  );
}
