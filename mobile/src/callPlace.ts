// T042 on mobile: joining a call where the server has the person, the main
// room or a breakout room, and reading that place again.
import { client } from "./client";
import type { CallConnection } from "./Workspace";
import {
  breakoutPaths,
  joinCallPlace,
  readCallPlace,
  type BreakoutView,
} from "../../shared/communication/breakouts";

const root = (company: string) => `/companies/${company}`;

/** A grant for the person's current place; `place` is null outside meetings. */
export async function joinNativePlace(company: string, deviceId: string, call: string, current?: () => boolean): Promise<CallConnection> {
  let view: BreakoutView | null = null;
  const { connection, place } = await joinCallPlace<CallConnection>({
    current,
    place: async () => {
      const read = await readCallPlace(() => client.request<unknown>(root(company) + breakoutPaths.forCall(call)));
      view = read.view;
      return read.place;
    },
    main: (follows) => client.request<CallConnection>(`${root(company)}/calls/${call}/token`, "POST", { deviceId, ...(follows ? { breakouts: true } : {}) }),
    room: (to) =>
      client.request<CallConnection>(`${root(company)}${breakoutPaths.base(view!.meetingId, view!.occurrenceId)}/token`, "POST", {
        deviceId,
        roomId: to.roomId,
        generation: to.generation,
      }),
  });
  return { ...connection, place };
}
