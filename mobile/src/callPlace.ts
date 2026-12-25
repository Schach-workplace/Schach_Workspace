// T042 on mobile: joining a call where the server has the person, the main
// room or a breakout room, and reading that place again.
import { client } from "./client";
import type { CallConnection } from "./features/shell/workspaceTypes";
import {
  breakoutPaths,
  joinCallPlace,
  readCallPlace,
  type BreakoutView,
} from "../../shared/communication/breakouts";

const root = (company: string) => `/companies/${company}`;

/**
 * A grant for the person's current place; `place` is null outside meetings.
 * extra: more fields of the main-room token request (T028 lifecycleReports).
 * Call requests (T030): a 403/404 here is about the call, not the company.
 */
export async function joinNativePlace(
  company: string,
  deviceId: string,
  call: string,
  current?: () => boolean,
  extra?: Record<string, unknown>,
): Promise<CallConnection> {
  let view: BreakoutView | null = null;
  const { connection, place } = await joinCallPlace<CallConnection>({
    current,
    place: async () => {
      // A call request (T030): its 404 (no meeting's call) is no change of access.
      const read = await readCallPlace(() => client.requestCall<unknown>(root(company) + breakoutPaths.forCall(call)));
      view = read.view;
      return read.place;
    },
    main: (follows) => client.requestCall<CallConnection>(`${root(company)}/calls/${call}/token`, "POST", { deviceId, ...extra, ...(follows ? { breakouts: true } : {}) }),
    room: (to) =>
      client.request<CallConnection>(`${root(company)}${breakoutPaths.base(view!.meetingId, view!.occurrenceId)}/token`, "POST", {
        deviceId,
        roomId: to.roomId,
        generation: to.generation,
      }),
  });
  return { ...connection, deviceId, place };
}
