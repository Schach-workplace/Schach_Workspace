// M9-T11.3: a host asks this person to present. The signal carries no name, so the app says "The host".
import { useEffect, useState } from "react";
import { acquireRealtime } from "../../../realtime";

export function useShareRequest({ company, meetingId, occurrenceId }: {
  company: string;
  meetingId: string;
  occurrenceId: string;
}) {
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    const lease = acquireRealtime(company);
    const stop = lease?.connection.onModeration((frame) => {
      if (frame.meetingId === meetingId && frame.occurrenceId === occurrenceId && frame.action === "share_requested") setAsked(true);
    });
    return () => {
      stop?.();
      lease?.release();
    };
  }, [company, meetingId, occurrenceId]);
  return { asked, answer: () => setAsked(false) };
}
