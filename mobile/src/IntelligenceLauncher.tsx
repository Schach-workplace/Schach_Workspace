import { useState } from "react";
import { Action, Sheet } from "./ConnectUI";
import { useWorkspace } from "./Workspace";
import IntelligenceScreen from "./IntelligenceScreen";
import type { IntelligenceChoice } from "./IntelligenceSelection";
import type { IntelligenceOperation } from "./intelligenceClient";
export default function IntelligenceLauncher({
  choices = [],
  operation = "summary",
  label = "Local assistance",
  sourceRead,
}: {
  choices?: IntelligenceChoice[];
  operation?: IntelligenceOperation;
  label?: string;
  sourceRead?: { ready: boolean; denied: boolean };
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Action title={label} onPress={() => setOpen(true)} />
      {open && (
        <IntelligenceSheet choices={choices} sourceRead={sourceRead} operation={operation} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

export function IntelligenceSheet({ choices, sourceRead, operation = "summary", onClose }: {
  choices: IntelligenceChoice[];
  sourceRead?: { ready: boolean; denied: boolean };
  operation?: IntelligenceOperation;
  onClose: () => void;
}) {
  const w = useWorkspace();
  return (
    <Sheet title="Local assistance" onClose={onClose}>
      <IntelligenceScreen
        key={w.company + ":" + w.session?.user.id + ":" + w.policyEpoch}
        choices={choices}
        sourceRead={sourceRead}
        initialOperation={operation}
      />
    </Sheet>
  );
}
