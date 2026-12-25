// M5-T05.4: the receipts of one expense. A photo and a text show in the app, a PDF opens in another app. Save or share
// uses the window of the phone. A receipt can be removed only while the expense is a draft (G-FIN-C13).
// Nothing is kept on the phone: a file for the share window is deleted again after it.
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { formatFileSize } from "../../../../shared/communication/channelFiles";
import { client } from "../../client";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { FileView } from "../../ui/FileView";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { ScreenState } from "../../ui/ScreenState";
import { downloadPath } from "../chat/logic/mediaDownload";
import type { ExpenseDetail } from "../expenses/useExpense";
import { useExpenseAction } from "../expenses/useExpenseAction";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { fileMime } from "../tasks/ProofScreen";
import { ExpenseState, useOffline, useShownExpense } from "./ExpenseScreen";

/** What the server sends on top of the shared type. */
type Receipt = { id: string; fileName: string; mimeType?: string; size?: number };

const PAGE = "/expense/receipt";
const NOT_OPENED = "Could not open the receipt";
/** A longer text makes the page slow. It opens in another app. */
const TEXT_LIMIT = 200_000;

export type ReceiptScreenProps = {
  id: string;
  receiptId: string; // "": the first one
};

export function ReceiptScreen({ id, receiptId }: ReceiptScreenProps) {
  const page = useShownExpense(id);
  if (page.detail) return <Receipts expense={page.detail.expense} receiptId={receiptId} reload={page.reload} />;
  return (
    <PageFrame page={PAGE} id={id} title="Receipt" offlineTitle="This receipt needs internet">
      <ExpenseState page={page} />
    </PageFrame>
  );
}

type ReceiptsProps = { expense: ExpenseDetail["expense"]; receiptId: string; reload: () => void };

function Receipts({ expense, receiptId, reload }: ReceiptsProps) {
  const { company } = useWorkspace();
  const say = useMessage();
  const offline = useOffline();
  const { rights, busy, removeReceipt } = useExpenseAction(expense);
  const [removed, setRemoved] = useState<readonly string[]>([]); // until the expense is read again
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const sharing = useRef(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const receipts: Receipt[] = expense.receipts.filter((one) => !removed.includes(one.id));
  const at = receiptId ? receipts.findIndex((one) => one.id === receiptId) : 0;
  const receipt = receipts.at(at === -1 ? receipts.length : at);
  const mimeType = receipt ? fileMime(receipt) : "";
  const count =
    receipts.length > 1 ? `${at + 1} of ${receipts.length}` : mimeType.startsWith("image/") ? "1 photo" : "1 file";
  const path = `/companies/${company}/expense-receipts/${receipt?.id}`;

  const toExpense = () => router.dismissTo({ pathname: "/expense/[id]", params: { id: expense.id, company } });
  const show = (next: Receipt) => router.setParams({ receipt: next.id });

  // The window of the phone saves, shares or opens the file
  async function share() {
    if (!receipt || sharing.current) return;
    const generation = client.generation;
    sharing.current = true;
    try {
      await downloadPath(path, receipt.id);
    } catch {
      if (generation !== client.generation || !alive.current) return;
      say({
        kind: "failed",
        title: NOT_OPENED,
        detail: offline ? "Check your connection." : "Try again in a moment.",
        action: {
          label: "Try again",
          onPress: () => {
            if (alive.current) void share();
          },
        },
      });
    } finally {
      sharing.current = false;
    }
  }

  function askToRemove() {
    if (offline)
      return say({ kind: "failed", title: "Removing needs internet", detail: "The receipt is still there." });
    setError("");
    setAsking(true);
  }

  async function remove() {
    if (!receipt) return;
    const gone = receipt.id;
    let done = false;
    const failure = await removeReceipt(
      gone,
      async () => true, // the sheet has asked
      () => {
        done = true;
        say({ kind: "done", title: "Receipt removed" });
        if (!alive.current) return;
        setAsking(false);
        const rest = receipts.filter((one) => one.id !== gone);
        const next = rest.at(Math.min(at, rest.length - 1));
        if (!next) return toExpense();
        setRemoved((old) => [...old, gone]);
        show(next);
      },
    );
    // A failure after the removal is only about the lists, and the strip tells it
    if (done || !failure || !alive.current) return;
    setError("We do not know if the receipt was removed. We read the expense again.");
    reload();
  }

  return (
    <PageFrame
      page={PAGE}
      id={expense.id}
      title="Receipt"
      subtitle={receipt ? [expense.code, count].filter(Boolean).join(", ") : expense.code}
      offlineTitle="This receipt needs internet"
      scroll={false}
      actions={
        receipt
          ? [
              ...(rights.canRemoveReceipts
                ? [{ icon: icons.remove, label: "Remove receipt", onPress: askToRemove, testID: "receipt-remove" }]
                : []),
              { icon: icons.save, label: "Save or share", onPress: () => void share(), testID: "receipt-share" },
            ]
          : []
      }
      strip={
        receipt && receipts.length > 1 ? (
          <ActionStrip>
            {at > 0 ? (
              <Button
                label="Previous"
                spokenLabel="Previous receipt"
                icon={icons.previous}
                testID="receipt-previous"
                onPress={() => show(receipts[at - 1])}
              />
            ) : null}
            {at < receipts.length - 1 ? (
              <Button
                label="Next"
                spokenLabel="Next receipt"
                icon={icons.open}
                iconAfter
                testID="receipt-next"
                onPress={() => show(receipts[at + 1])}
              />
            ) : null}
          </ActionStrip>
        ) : undefined
      }
    >
      {receipt ? (
        <OneReceipt key={receipt.id} receipt={receipt} mimeType={mimeType} path={path} onOpen={() => void share()} />
      ) : (
        <ScreenState
          icon={icons.expense}
          title="This receipt is not there"
          detail="Look at the receipts of the expense."
          action={{ label: "Open the expense", onPress: toExpense }}
        />
      )}
      <ConfirmSheet
        open={asking && !!receipt && rights.canRemoveReceipts}
        title="Remove this receipt?"
        detail={receipt ? `${receipt.fileName} is taken away from this draft.` : undefined}
        detailIcon={icons.expense}
        danger
        final
        confirmLabel="Remove receipt"
        confirmIcon={icons.remove}
        busy={busy}
        busyLabel="Removing…"
        error={error || undefined}
        onConfirm={() => void remove()}
        onClose={() => setAsking(false)}
      />
    </PageFrame>
  );
}

type OneReceiptProps = { receipt: Receipt; mimeType: string; path: string; onOpen: () => void };

function OneReceipt({ receipt, mimeType, path, onOpen }: OneReceiptProps) {
  const isText = mimeType.startsWith("text/") && (receipt.size ?? 0) <= TEXT_LIMIT;
  const [words, setWords] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [run, setRun] = useState(0);

  useEffect(() => {
    if (!isText) return;
    let live = true;
    const stop = new AbortController();
    const generation = client.generation;
    fetch(`${client.endpoint}/api${path}`, {
      headers: { Authorization: "Bearer " + client.token },
      signal: stop.signal,
    })
      .then((answer) => {
        if (!answer.ok) throw new Error(NOT_OPENED);
        return answer.text();
      })
      .then((value) => {
        if (live && generation === client.generation) setWords(value);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
      stop.abort();
    };
  }, [isText, path, run]);

  if (isText && failed)
    return (
      <ScreenState
        icon={icons.failed}
        title={NOT_OPENED}
        detail="Check your connection."
        action={{
          label: "Try again",
          icon: icons.retry,
          onPress: () => {
            setFailed(false);
            setRun(run + 1);
          },
        }}
      />
    );
  if (isText && words === null) return <Loading label="Loading the receipt" />;
  return (
    <FileView
      file={{
        name: receipt.fileName,
        mimeType,
        size: receipt.size === undefined ? undefined : formatFileSize(receipt.size),
        ...(mimeType.startsWith("image/")
          ? {
              uri: `${client.endpoint}/api${path}`,
              headers: { Authorization: "Bearer " + client.token },
            }
          : {}),
        ...(words === null ? {} : { text: words }),
      }}
      onOpen={onOpen}
    />
  );
}
