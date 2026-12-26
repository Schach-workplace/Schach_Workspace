// T042: joining a call from the web: the main room, or the breakout room the
// server has the person in. Kept apart from the call screen, which is loaded
// only when there is a call.
import type { CallConnection } from './CallRoom';
import { registerWebDevice } from './webDevice';
import {
  breakoutPaths,
  joinCallPlace,
  readCallPlace,
  type BreakoutPlace,
  type BreakoutView,
} from '../../../shared/communication/breakouts';

/** A request relative to the company (GET without a body, POST with one). */
export type CompanyRequest = <T>(path: string, body?: unknown, method?: string) => Promise<T>;

/** A connection and the place it is for (null: not a meeting's call). */
export interface PlacedConnection extends CallConnection {
  place?: BreakoutPlace | null;
}

/**
 * moveHere: the person is in the call on another device, or in a tab that was
 * cut off, and chose to continue here.
 * extra: more fields of the main-room token request (T028 lifecycleReports).
 * The answer names the device it was issued to (deviceId, T033 renewals).
 */
export async function joinCall(
  request: CompanyRequest,
  userId: string,
  callId: string,
  current?: () => boolean,
  extra?: Record<string, unknown>,
  moveHere = false,
): Promise<PlacedConnection> {
  // Reuses this browser's registration.
  const deviceId = await registerWebDevice(userId);
  // T033: the person's place moves from their other device to this one first.
  // After that this browser joins like any other time, also a breakout room.
  if (moveHere) {
    if (current && !current()) throw new Error('The call is no longer open in this workspace.');
    await request(`/calls/${encodeURIComponent(callId)}/handoff`, { deviceId, stage: true }).catch((error: unknown) => {
      // The other place has ended meanwhile, so nothing is in the way.
      if ((error as { code?: string } | null)?.code !== 'handoff_unavailable') throw error;
    });
  }
  let view: BreakoutView | null = null;
  const { connection, place } = await joinCallPlace<CallConnection>({
    current,
    place: async () => {
      const read = await readCallPlace(() => request<unknown>(breakoutPaths.forCall(callId), undefined, 'GET'));
      view = read.view;
      return read.place;
    },
    main: (follows) => request<CallConnection>(`/calls/${encodeURIComponent(callId)}/token`, { deviceId, ...extra, ...(follows ? { breakouts: true } : {}) }),
    room: (to) => request<CallConnection>(`${breakoutPaths.base(view!.meetingId, view!.occurrenceId)}/token`, { deviceId, roomId: to.roomId, generation: to.generation }),
  });
  return { ...connection, deviceId, place };
}
