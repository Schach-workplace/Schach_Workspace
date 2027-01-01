// A report about a message, a person or an AI answer. The server tells the founder and the administrators of the
// company, never the reported person. Google Play and the App Store ask for this in every app with chat.
import { useState } from "react";
import { client } from "../../client";
import { useMessage } from "../../ui/Message";
import { notSentMessage } from "../shell/keepForm";

export type ReportTarget =
  | { kind: "message"; conversationId: string; messageId: string }
  | { kind: "person"; userId: string }
  | { kind: "ai_answer"; text: string };

export const REPORT_REASONS = {
  harassment: "Insult or harassment",
  hate: "Hate against a person or group",
  sexual: "Sexual content",
  violence: "Violence or threat",
  spam: "Spam or fraud",
  false: "Wrong or misleading",
  private: "Private data of somebody",
  other: "Something else",
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;
export const reasonWords = (reason: string) =>
  Object.hasOwn(REPORT_REASONS, reason) ? REPORT_REASONS[reason as ReportReason] : REPORT_REASONS.other;

export const reportTexts = { noReason: "Choose a reason.", noDetails: "Describe what is wrong." };

export function useReport(company: string, target: ReportTarget, onDone: () => void) {
  const say = useMessage();
  const [reason, setReason] = useState<ReportReason | "">("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    if (busy) return;
    if (!reason) return setError(reportTexts.noReason);
    if (reason === "other" && !details.trim()) return setError(reportTexts.noDetails);
    setBusy(true);
    setError("");
    const root = `/companies/${encodeURIComponent(company)}`;
    const what = { reason, details: details.trim() };
    try {
      if (target.kind === "message")
        await client.request(
          `${root}/conversations/${encodeURIComponent(target.conversationId)}/messages/${encodeURIComponent(target.messageId)}/report`,
          "POST",
          what,
        );
      else await client.request(`${root}/reports`, "POST", { ...target, ...what });
      say({
        kind: "done",
        title: "Report sent",
        detail: target.kind === "ai_answer" ? "An administrator checks it." : "An administrator checks it. The person is not told.",
      });
      onDone();
    } catch (failure) {
      const { title, detail } = notSentMessage(failure, { title: "The report was not sent" });
      setError([title, detail].filter(Boolean).join(". "));
    } finally {
      setBusy(false);
    }
  }

  return {
    reason,
    details,
    busy,
    error,
    send,
    setReason: (next: ReportReason) => {
      setReason(next);
      setError("");
    },
    setDetails: (words: string) => {
      setDetails(words);
      setError("");
    },
  };
}
export type Report = ReturnType<typeof useReport>;
