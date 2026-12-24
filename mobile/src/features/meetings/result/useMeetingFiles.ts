// M9-T15.2: the recordings and the transcript of one call, as far as the server lists them for this person.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { TranscriptView } from "../../../../../shared/communication/callCaptions";
import type { CallRecordingView } from "../../../../../shared/communication/callRecording";
import { nativeCaptionApi } from "../../../callCaptionsClient";
import { listRecordingPage } from "../../../callRecordingClient";
import { isRefused } from "../../shell/accessRule";

const MOST_PAGES = 5; // the list is of the whole chat: an old call can stand far down
const GONE = ["deleted", "expired"];

export interface MeetingFilesOptions {
  company: string;
  conversationId: string;
  callId: string;
  occurrenceId: string;
}

export function useMeetingFiles({ company, conversationId, callId, occurrenceId }: MeetingFilesOptions) {
  const [recordings, setRecordings] = useState<CallRecordingView[]>([]);
  const [transcript, setTranscript] = useState<TranscriptView | null>(null);
  const [failed, setFailed] = useState(false);
  const reading = useRef(0);

  async function findRecordings() {
    const found: CallRecordingView[] = [];
    let cursor = "";
    for (let page = 0; page < MOST_PAGES; page++) {
      const next = await listRecordingPage(company, conversationId, cursor || undefined, occurrenceId || undefined);
      found.push(...next.recordings.filter((one) => one.callId === callId && !GONE.includes(one.state)));
      if (!next.nextCursor || found.length) break;
      cursor = next.nextCursor;
    }
    return found;
  }

  async function load() {
    const mine = ++reading.current;
    const [first, second] = await Promise.allSettled([
      findRecordings(),
      nativeCaptionApi(company).transcripts(conversationId),
    ]);
    if (mine !== reading.current) return;
    if (first.status === "fulfilled") setRecordings(first.value);
    else if (isRefused(first.reason)) setRecordings([]);
    if (second.status === "fulfilled") setTranscript(second.value.find((one) => one.callId === callId) ?? null);
    else if (isRefused(second.reason)) setTranscript(null);
    setFailed([first, second].some((one) => one.status === "rejected" && !isRefused(one.reason)));
  }

  const loadEvent = useEffectEvent(load);
  useEffect(() => {
    if (!conversationId || !callId) return;
    const cycle = reading;
    void Promise.resolve().then(() => loadEvent());
    return () => {
      cycle.current++;
    };
  }, [company, conversationId, callId, occurrenceId]);

  return { recordings, transcript, failed, load };
}
