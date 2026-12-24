// No drawing: follows the sheet Check what you share
// M5-T09.2: the expenses of the page as a CSV file, with the filter that is on. Short list or full list.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { LedgerFilters } from "../../../ledgerFilters";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { RadioRow } from "../../../ui/RadioRow";
import { ShareCheckSheet } from "../../../ui/ShareCheckSheet";
import { Sheet } from "../../../ui/Sheet";
import { space } from "../../../ui/theme";
import { Tick } from "../../../ui/Tick";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { NativeExpense } from "../../shell/workspaceTypes";
import { SHORT_LIMIT, useExpenseExport, type ExportKind } from "./useExpenseExport";

export type ExportExpensesSheetProps = {
  open: boolean;
  onClose: () => void;
  rows: readonly NativeExpense[]; // what the page shows now
  filters: LedgerFilters; // with which the page made these rows (filterLedger)
};

const TITLE = "Share expenses as a file";
const count = (rows: number) => `${rows.toLocaleString("en-US")} ${rows === 1 ? "expense matches" : "expenses match"} your filter`;

export function ExportExpensesSheet({ open, onClose, rows, filters }: ExportExpensesSheetProps) {
  const { refresh } = useWorkspace();
  const say = useMessage();
  const [kind, setKind] = useState<ExportKind>("short");
  const [ticked, setTicked] = useState("");
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false); // it must be read again before it can be shared
  const [checking, setChecking] = useState(false);
  const { basis, share, busy } = useExpenseExport({ open, kind, rows, filters });
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    setKind("short");
    setTicked("");
    setError("");
    setChanged(false);
  }

  if (!rows.length)
    return (
      <Sheet open={open} title={TITLE} onClose={onClose}>
        <View style={styles.empty}>
          <Notice text="No expense matches your filter, so there is nothing to share." />
        </View>
      </Sheet>
    );

  const tooMany = kind === "short" && rows.length > SHORT_LIMIT;

  async function checkAgain() {
    setChecking(true);
    try {
      await refresh("finance");
      setChanged(false);
      setError("");
    } catch {
      setError("The expenses could not be read. Check your internet, then try again.");
    } finally {
      setChecking(false);
    }
  }

  async function send() {
    if (checking) return;
    if (tooMany) {
      say({
        kind: "missing",
        title: `The short list can take only ${SHORT_LIMIT}`,
        detail: "Choose the full list, or use a filter first.",
      });
      return;
    }
    if (changed) {
      say({ kind: "missing", title: "The expenses changed", detail: "Tap Check again first." });
      return;
    }
    if (ticked !== basis) {
      say({ kind: "missing", title: "Tick the box first", detail: "Say that you checked who will get this." });
      return;
    }
    setError("");
    const answer = await share();
    if (!answer) return;
    if (answer === "shared") {
      onClose();
      // The phone does not tell whether the file was really sent
      say({ kind: "done", title: "File is ready", detail: count(rows.length) });
      return;
    }
    if (answer === "changed") {
      setTicked("");
      setChanged(true);
      return;
    }
    setError(
      answer === "offline"
        ? "The file needs internet. Try again when you are online."
        : answer === "refusedByPhone"
          ? "The phone could not share the file. Try again."
          : "The file could not be made. Try again.",
    );
  }

  return (
    <ShareCheckSheet
      open={open}
      title={TITLE}
      contents={
        kind === "short"
          ? [count(rows.length), "Code, title, date, amount and status"]
          : [
              count(rows.length),
              "Vendor, invoice number, department, category, project, task and payment",
              "Names of the people who added them, the purpose and all notes",
            ]
      }
      shareLabel="Share file"
      busy={busy}
      error={error}
      onShare={() => void send()}
      onClose={onClose}
    >
      <View accessibilityRole="radiogroup" accessibilityLabel="Which list" style={styles.rows}>
        <RadioRow
          label="Short list"
          detail={`Up to ${SHORT_LIMIT} expenses`}
          selected={kind === "short"}
          onPress={() => {
            if (!busy) setKind("short");
          }}
        />
        <RadioRow
          label="Full list"
          detail="All of them, with notes and payments"
          selected={kind === "full"}
          onPress={() => {
            if (!busy) setKind("full");
          }}
        />
      </View>
      {tooMany ? (
        <Notice
          kind="red"
          text={`The short list can take only ${SHORT_LIMIT} expenses. Choose the full list, or use a filter first.`}
        />
      ) : changed ? (
        <Notice
          kind="red"
          text="An expense changed in the meantime. Check again before you share."
          action={{ label: checking ? "Checking…" : "Check again", onPress: () => void checkAgain() }}
        />
      ) : (
        <View style={styles.rows}>
          <Tick
            label="I checked who will get this"
            on={ticked === basis}
            onChange={(on) => {
              if (!busy) setTicked(on ? basis : "");
            }}
          />
        </View>
      )}
    </ShareCheckSheet>
  );
}

const styles = StyleSheet.create({
  // The rows bring their own space at the sides
  rows: { marginHorizontal: -space.lg },
  empty: { paddingTop: space.xs, paddingHorizontal: space.lg },
});
