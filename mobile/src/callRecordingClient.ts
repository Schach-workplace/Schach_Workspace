// T044: the native client's recording routes and the consent step of joining.
// The server decides everything; this module only reads its view and sends
// the host's start/stop and the person's own consent decision.
import { client } from "./client";
import {
  isRecordingConsentRequired,
  readRecording,
  readRecordingPage,
  recordingBlocksJoin,
  recordingPaths,
  RECORDING_CONSENT_REQUIRED,
  type CallRecordingStatus,
  type CallRecordingView,
} from "../../shared/communication/callRecording";

/** The shared paths start with /api, which the native client adds itself. */
export function apiPath(path: string) {
  return path.replace(/^\/api(?=\/)/, "");
}

/** Reads the status route; an older or partial response shows nothing. */
export function readRecordingStatus(value: unknown): CallRecordingStatus {
  const record = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    recording: readRecording(record.recording),
    canRecord: record.canRecord === true,
    available: record.available === true,
  };
}

const recordingOf = (value: unknown) => readRecording((value as { recording?: unknown } | null | undefined)?.recording);

export async function fetchRecordingStatus(company: string, callId: string) {
  return readRecordingStatus(await client.request<unknown>(apiPath(recordingPaths.status(company, callId))));
}

export async function startRecording(company: string, callId: string, retryKey: string) {
  return recordingOf(await client.request<unknown>(apiPath(recordingPaths.start(company, callId)), "POST", { retryKey }));
}

export async function answerRecordingConsent(company: string, callId: string, recordingId: string, decision: "granted" | "declined") {
  return recordingOf(
    await client.request<unknown>(apiPath(recordingPaths.consent(company, callId)), "POST", { recordingId, decision }),
  );
}

export async function stopRecording(company: string, callId: string, recordingId: string) {
  return recordingOf(await client.request<unknown>(apiPath(recordingPaths.stop(company, callId)), "POST", { recordingId }));
}

/** conversationId null: every recording of the company (company admins). */
export async function listRecordings(company: string, conversationId: string | null): Promise<CallRecordingView[]> {
  return (await listRecordingPage(company, conversationId)).recordings;
}

export async function listRecordingPage(company: string, conversationId: string | null, cursor?: string, occurrenceId?: string) {
  return readRecordingPage(await client.request<unknown>(apiPath(conversationId === null ? recordingPaths.companyList(company, cursor, occurrenceId) : recordingPaths.list(company, conversationId, cursor, occurrenceId))));
}

export async function deleteRecording(company: string, recordingId: string) {
  return recordingOf(await client.request<unknown>(apiPath(recordingPaths.remove(company, recordingId)), "DELETE"));
}

/** The authorized play route; played with the session's bearer header, never a public URL. */
export function recordingPlayUri(company: string, recordingId: string) {
  return client.endpoint + recordingPaths.play(company, recordingId);
}

/** The file of a recording for saveToPhone, named after its meeting or chat and its day. */
export function recordingFile(company: string, view: CallRecordingView, place: string) {
  const at = new Date(view.startedAt || view.requestedAt);
  const two = (n: number) => String(n).padStart(2, "0");
  const day = Number.isFinite(at.getTime()) ? ` ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}` : "";
  const ending = view.mimeType?.startsWith("audio/") ? "m4a" : "mp4";
  return { path: apiPath(recordingPaths.download(company, view.id)), name: `${place || "Call recording"}${day}.${ending}` };
}

export type RecordingConsentAnswer = "granted" | "declined" | "dismissed";
/** Shows the consent sheet for a recording that waits for this person. */
export type RecordingConsentAsk = (status: CallRecordingStatus) => Promise<RecordingConsentAnswer>;

export const RECORDING_DECLINED_MESSAGE =
  "You declined the recording, so you did not join. You cannot join this call while it is being recorded without your consent.";
export const RECORDING_DISMISSED_MESSAGE = "You did not join the call. It is being recorded and needs your consent first.";
export const RECORDING_CONSENT_ELSEWHERE_MESSAGE =
  "This call is being recorded. Join it from its chat, so that you can answer the question about the recording first.";

export class RecordingJoinRefused extends Error {
  constructor(message: string, public code: string) {
    super(message);
  }
}

/**
 * Runs a join-token request. When the server refuses it with 409
 * recording_consent_required, reads the recording status, asks the person,
 * sends their decision and retries the token once after a consent. A decline
 * (or a dismissed prompt) keeps the person out of the call.
 */
export async function withRecordingConsent<T>(
  company: string,
  callId: string,
  attempt: () => Promise<T>,
  ask?: RecordingConsentAsk,
): Promise<T> {
  try {
    return await attempt();
  } catch (error) {
    if (!isRecordingConsentRequired(error)) throw error;
    if (!ask) throw new RecordingJoinRefused(RECORDING_CONSENT_ELSEWHERE_MESSAGE, RECORDING_CONSENT_REQUIRED);
    const status = await fetchRecordingStatus(company, callId);
    const view = status.recording;
    if (recordingBlocksJoin(view)) {
      const answer = await ask(status);
      if (answer === "dismissed") throw new RecordingJoinRefused(RECORDING_DISMISSED_MESSAGE, "recording_consent_dismissed");
      if (answer !== "granted") {
        // Best effort: the person stays out either way.
        await answerRecordingConsent(company, callId, view.id, "declined").catch(() => {});
        throw new RecordingJoinRefused(RECORDING_DECLINED_MESSAGE, "recording_declined");
      }
      await answerRecordingConsent(company, callId, view.id, "granted");
    }
    return attempt();
  }
}
