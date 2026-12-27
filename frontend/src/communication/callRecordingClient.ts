// T044: the web client of the call recording routes. The server decides
// everything; this module only reads its views and sends the host's start and
// stop and each person's consent decision (shared/communication/callRecording).
import { ApiError, request, serverURL } from '../data/api';
import { businessKey } from '../data/businessAttempts';
import {
  isRecordingConsentRequired,
  readRecording,
  readRecordingPage,
  recordingBlocksJoin,
  recordingPaths,
  type CallRecordingStatus,
  type CallRecordingView,
} from '../../../shared/communication/callRecording';

export type RecordingDecision = 'granted' | 'declined';
/** The person's answer to the consent sheet; `dismissed` closes it without a decision. */
export type ConsentAnswer = RecordingDecision | 'dismissed';

// recordingPaths are absolute (`/api/...`); request() adds the `/api` prefix.
const route = (path: string) => path.replace(/^\/api/, '');

function readStatus(value: unknown): CallRecordingStatus {
  const status = (value ?? {}) as Partial<Record<keyof CallRecordingStatus, unknown>>;
  return {
    recording: readRecording(status.recording),
    canRecord: status.canRecord === true,
    available: status.available === true,
  };
}

const readResult = (value: unknown) => readRecording((value as { recording?: unknown } | null)?.recording);

/**
 * Recording routes for one company. Requests go straight to the API, not
 * through the room's command helper: a refusal here (403 not host, 404 on a
 * server without recording) must never be read as losing the room.
 */
export function recordingApi(company: string) {
  return {
    company,
    status: async (callId: string) => readStatus(await request(route(recordingPaths.status(company, callId)))),
    start: async (callId: string) =>
      readResult(
        await request(route(recordingPaths.start(company, callId)), {
          method: 'POST',
          body: { retryKey: businessKey() },
        }),
      ),
    consent: async (callId: string, recordingId: string, decision: RecordingDecision) =>
      readResult(
        await request(route(recordingPaths.consent(company, callId)), {
          method: 'POST',
          body: { recordingId, decision },
        }),
      ),
    stop: async (callId: string, recordingId: string) =>
      readResult(
        await request(route(recordingPaths.stop(company, callId)), { method: 'POST', body: { recordingId } }),
      ),
    list: async (conversationId: string) => {
      return readRecordingPage(await request(route(recordingPaths.list(company, conversationId)))).recordings;
    },
    /** Company admins: every recording of the company. */
    listCompany: async () => {
      return readRecordingPage(await request(route(recordingPaths.companyList(company)))).recordings;
    },
    listPage: async (conversationId: string | null, cursor?: string, occurrenceId?: string) =>
      readRecordingPage(await request(route(conversationId === null ? recordingPaths.companyList(company, cursor, occurrenceId) : recordingPaths.list(company, conversationId, cursor, occurrenceId)))),
    remove: async (recordingId: string) =>
      readResult(await request(route(recordingPaths.remove(company, recordingId)), { method: 'DELETE' })),
    /** Same-origin, cookie-authorized media source; never a public URL. */
    playURL: (recordingId: string) => serverURL(recordingPaths.play(company, recordingId)),
    downloadURL: (recordingId: string) => serverURL(recordingPaths.download(company, recordingId)),
  };
}

export type RecordingApi = ReturnType<typeof recordingApi>;

export const RECORDING_DECLINED_MESSAGE =
  'You declined the recording, so you did not join. You cannot join this call while it is recorded.';
export const RECORDING_DISMISSED_MESSAGE =
  'You did not join. This call is being recorded and needs your consent first.';

/** The person chose not to take part in a recorded call. */
export class RecordingDeclinedError extends Error {
  constructor(message = RECORDING_DECLINED_MESSAGE) {
    super(message);
    this.name = 'RecordingDeclinedError';
  }
}

/**
 * Requests the join token. A recording waiting for this person's consent is
 * answered first: before the token when the call row already showed it
 * (prejoin), or after a 409 `recording_consent_required`, which reads the
 * status, asks, records the decision and retries the token once.
 */
export async function joinWithRecordingConsent<T>(
  token: () => Promise<T>,
  api: Pick<RecordingApi, 'status' | 'consent'> | undefined,
  callId: string,
  ask: (view: CallRecordingView) => Promise<ConsentAnswer>,
  known?: CallRecordingView | null,
): Promise<T> {
  const answer = async (view: CallRecordingView) => {
    const decision = await ask(view);
    if (decision === 'granted') {
      await api!.consent(callId, view.id, 'granted');
      return;
    }
    if (decision === 'dismissed') throw new RecordingDeclinedError(RECORDING_DISMISSED_MESSAGE);
    // Best effort: the person stays out either way.
    await api!.consent(callId, view.id, 'declined').catch(() => undefined);
    throw new RecordingDeclinedError();
  };
  if (api && recordingBlocksJoin(known)) await answer(known);
  try {
    return await token();
  } catch (e) {
    if (!api || !isRecordingConsentRequired(e)) throw e;
    const { recording } = await api.status(callId);
    if (recordingBlocksJoin(recording)) await answer(recording);
    return token();
  }
}

const actionText: Record<string, string> = {
  recording_unavailable: 'Recording is not available on this server.',
  forbidden: 'Only the host, or a company admin who is in the call, can record it.',
  recording_guests_present: 'A guest is in this call. It cannot be recorded while a guest takes part.',
  recording_stopping: 'A recording of this call is being stopped. Try again in a moment.',
  recording_active: 'A recording is already running.',
  recording_host_absent: 'Join the call before you record it.',
  recording_not_active: 'No recording is running.',
  call_ended: 'The call has ended.',
  not_found: 'This recording is no longer available.',
};

/** A plain explanation of a refused recording action. */
export function recordingErrorText(error: unknown): string {
  if (error instanceof ApiError && actionText[error.code]) return actionText[error.code];
  return error instanceof Error && error.message ? error.message : 'The recording action failed.';
}
