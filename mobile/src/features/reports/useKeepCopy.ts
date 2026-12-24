// M6-T06.1: makes a fixed copy of a report. A lost answer is sent again with the same key and the same time.
import { useState } from "react";
import { validHistoricalRequest, type HistoricalRequest } from "../../../../shared/reports/types";
import { useExecutionMutation } from "../../execution";
import { copyErrorText, UNSURE } from "./copyWords";

export function useKeepCopy(onMade: (snapshotId: string) => void) {
  const action = useExecutionMutation("$report-capture");
  const [error, setError] = useState("");
  const { attempt, busy } = action;
  async function make(request: HistoricalRequest) {
    if (busy) return;
    if (!attempt && !validHistoricalRequest(request)) {
      setError("Check the time of the report.");
      return;
    }
    setError("");
    let made = false;
    try {
      await action.execute<{ snapshotId: string }>(
        "/reports/history/snapshots",
        attempt?.payload ?? { request },
        "POST",
        (answer) => {
          made = true;
          onMade(answer.snapshotId);
        },
      );
    } catch (problem) {
      if (made) return;
      const text = copyErrorText(problem);
      if (text) action.abandon(); // a clear no: nothing was made
      setError(text ?? UNSURE);
    }
  }
  return {
    make,
    busy,
    error: error || (attempt && !busy ? UNSURE : ""),
    /** Sent, but no answer came: exactly this is sent again. */
    sent: attempt?.payload.request as HistoricalRequest | undefined,
    forget() {
      action.abandon();
      setError("");
    },
  };
}
