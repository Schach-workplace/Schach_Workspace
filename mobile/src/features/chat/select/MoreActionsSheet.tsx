import { useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { messageLink } from "../../../../../shared/communication/messageLink";
import type { ReceiptsView } from "../../../../../shared/communication/receipts";
import { client } from "../../../client";
import { Button } from "../../../ui/Button";
import { copyText } from "../../../ui/copyText";
import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import { ReportButtons, ReportFields } from "../../safety/ReportFields";
import { useReport } from "../../safety/report";
import { splitSentence } from "../../shell/messages";
import type { Message } from "../../shell/workspaceTypes";
import { useMessageActions } from "../logic/useMessageActions";
import { writtenWords } from "./messageWords";
import { SeenByList } from "./SeenByList";
import type { SelectionRights } from "./selection";

export type MoreActionsSheetProps = {
  open: boolean;
  message: Message;
  company: string;
  conversation: string;
  rights: SelectionRights;
  names: Record<string, string>;
  receipts: ReceiptsView | null;
  onRefresh: () => Promise<void>; // reads the chat again
  onEdit: () => void;
  onThread: () => void;
  onClose: () => void; // the message stays chosen
  onDone: () => void; // something was done: nothing is chosen any more
  children?: ReactNode; // rows of the slots
};

type Step = "menu" | "seen" | "delete" | "report";
const TITLE: Record<Step, string> = {
  menu: "Message",
  seen: "Who has seen it",
  delete: "Delete this message?",
  report: "Report this message",
};

// Everything for one message that has no icon in the bar. The question and the list of people stand in the same
// sheet: iOS does not open a second window while the first one closes
export function MoreActionsSheet({
  open, message, company, conversation, rights, names, receipts,
  onRefresh, onEdit, onThread, onClose, onDone, children,
}: MoreActionsSheetProps) {
  const say = useMessage();
  const [step, setStep] = useState<Step>("menu");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { remove, shareText } = useMessageActions({
    company, conversationId: conversation, message, names, onRefresh,
    onDone: () => leave(onDone),
    onError: (words) => {
      if (step === "delete") setError(words);
      else say({ kind: "failed", ...splitSentence(words) });
    },
  });
  const report = useReport(company, { kind: "message", conversationId: conversation, messageId: message.id }, () => leave(onDone));
  function leave(to: () => void) {
    setStep("menu");
    setError("");
    onClose();
    to();
  }
  const close = () => leave(() => undefined);
  // The sheet stays until the phone has shared: iOS shows its share window over it
  async function share() {
    await shareText();
    leave(onDone);
  }
  function copyLink() {
    const link = messageLink(client.endpoint, {
      companyId: company, conversationId: conversation, messageId: message.id,
    });
    void copyText(link, "Link", say);
    leave(onDone);
  }
  async function confirm() {
    setBusy(true);
    setError("");
    await remove();
    setBusy(false);
  }

  return (
    <Sheet
      open={open}
      title={TITLE[step]}
      onClose={close}
      busy={busy || report.busy}
      error={step === "report" ? report.error || undefined : error}
      actions={
        step === "delete" ? (
          <>
            {busy ? null : <Button label="Go back" icon={icons.back} onPress={close} />}
            <Button
              kind="danger"
              label="Delete"
              spokenLabel="Delete the message"
              icon={icons.remove}
              busy={busy}
              busyLabel="Deleting…"
              onPress={() => void confirm()}
              testID="chat-delete-confirm"
            />
          </>
        ) : step === "report" ? (
          <ReportButtons report={report} onBack={close} />
        ) : undefined
      }
    >
      {step === "delete" ? (
        <View style={styles.question}>
          <Text style={styles.words}>Everybody in this chat sees “Message removed” in its place.</Text>
          <Text style={styles.final}>You cannot undo this.</Text>
        </View>
      ) : step === "report" ? (
        <ReportFields report={report} intro="The founder, the CEO and the administrators of your company see this message and your report." />
      ) : step === "seen" && receipts ? (
        <SeenByList receipts={receipts} sequence={message.sequence} names={names} />
      ) : (
        <>
          {rights.edit ? (
            <MenuRow icon={icons.edit} label="Edit" onPress={() => leave(onEdit)} testID="chat-edit" />
          ) : null}
          {rights.seenBy ? (
            <MenuRow icon={icons.delivered} label="Who has seen it" onPress={() => setStep("seen")} testID="chat-seen-by" />
          ) : null}
          <MenuRow icon={icons.message} label="Open thread" onPress={() => leave(onThread)} testID="chat-open-thread" />
          {writtenWords(message) ? (
            <MenuRow icon={icons.share} label="Share text" onPress={() => void share()} testID="chat-share-text" />
          ) : null}
          <MenuRow
            icon={icons.guestLink}
            label="Copy link"
            detail="Only people who can read this chat can open it"
            onPress={copyLink}
            testID="chat-copy-link"
          />
          {children}
          {rights.report ? (
            <MenuRow icon={icons.missing} label="Report" danger onPress={() => setStep("report")} testID="chat-report" />
          ) : null}
          {rights.remove ? (
            <MenuRow icon={icons.remove} label="Delete" danger onPress={() => setStep("delete")} testID="chat-delete" />
          ) : null}
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  question: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.wide },
  words: { ...text.longText, color: color.ink },
  final: { ...text.rowTitle, color: color.ink },
});
