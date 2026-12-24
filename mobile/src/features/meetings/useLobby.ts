// M9-T03.4: the waiting room of one date: who waits, who is in, the lock, who has to wait and the seats.
// Everyone who can read the meeting sees the people. Only `host` may decide, and the server says who that is.
import { useCallback, useState } from "react";
import {
  MEETING_CAPACITY_MAX,
  MEETING_LOBBY_POLL_MS,
  capacityProblem,
  lobbyErrorText,
  lobbyPaths,
  lobbyQueue,
  parseMeetingLobby,
  type LobbyEntry,
  type LobbyMode,
} from "../../../../shared/communication/meetingLobby";
import { client, NativeApiError } from "../../client";
import { useMeetingPoll } from "../../useMeetingPoll";
import { isRefused, notAvailableText } from "../shell/accessRule";
import { useUnsavedForm } from "../shell/unsavedForm";

function errorText(e: unknown, fallback: string) {
  if (e instanceof NativeApiError) return lobbyErrorText(e.code, e.message || fallback);
  return (e as Error)?.message || fallback;
}
const describeReadError = (e: unknown) =>
  isRefused(e) ? notAvailableText : errorText(e, "The lobby could not be loaded. Retry.");

export interface LobbyOptions {
  company: string;
  meetingId: string;
  occurrenceId: string;
  pollMs?: number;
  /** The call lost its connection: nobody decides until the right of the host was read again. */
  reconnecting?: boolean;
}

/** The caller gives it a key of company, meeting and date (see useMeetingPoll). */
export function useLobby({
  company,
  meetingId,
  occurrenceId,
  pollMs = MEETING_LOBBY_POLL_MS,
  reconnecting = false,
}: LobbyOptions) {
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  // null: the person typed no number of seats
  const [typedSeats, setTypedSeats] = useState<string | null>(null);
  const read = useCallback(async () => {
    const next = parseMeetingLobby(await client.request<unknown>(lobbyPaths.view(company, meetingId, occurrenceId)));
    if (!next || next.lobby.occurrenceId !== occurrenceId) throw Error("The lobby could not be read.");
    return next;
  }, [company, meetingId, occurrenceId]);
  const { data: lobby, refresh, error: readError, denied } = useMeetingPoll(read, pollMs, describeReadError);
  const sent = useUnsavedForm(typedSeats !== null && typedSeats !== String(lobby?.lobby.capacity));
  if (denied && typedSeats !== null) setTypedSeats(null);

  async function act(key: string, run: () => Promise<unknown>) {
    setBusy(key);
    setNotice("");
    try {
      await run();
    } catch (e) {
      setNotice(errorText(e, "The change could not be saved. Retry."));
    } finally {
      setBusy("");
      void refresh();
    }
  }
  const decide = (e: LobbyEntry, action: "admit" | "reject" | "remove") =>
    act(action + e.id, () =>
      client.request(lobbyPaths.decide(company, meetingId, e.id, action), "POST", { expectedVersion: e.version }),
    );
  const changeSettings = (change: { lobbyMode: LobbyMode } | { capacity: number }) =>
    client.request(lobbyPaths.settings(company, meetingId), "POST", { occurrenceId, ...change });
  const maxSeats = lobby?.lobby.maxCapacity ?? MEETING_CAPACITY_MAX;

  return {
    /** Settings, own place and all entries. null until it was read, and after a refusal. */
    lobby,
    ...lobbyQueue(lobby?.entries ?? []),
    /** The buttons of the host are there only when this is true. */
    host: !!lobby?.lobby.canManage && !readError && !reconnecting,
    readError,
    refresh,
    /** Why the last decision was not saved. */
    notice,
    /** The key of the running decision, "" when nothing runs. */
    busy,
    letIn: (e: LobbyEntry) => decide(e, "admit"),
    refuse: (e: LobbyEntry) => decide(e, "reject"),
    remove: (e: LobbyEntry) => decide(e, "remove"),
    setLocked: (locked: boolean) =>
      act("lock", () => client.request(lobbyPaths.lock(company, meetingId), "POST", { occurrenceId, locked })),
    setMode: (lobbyMode: LobbyMode) => act("mode", () => changeSettings({ lobbyMode })),
    seats: typedSeats ?? String(lobby?.lobby.capacity ?? ""),
    seatsTyped: typedSeats !== null,
    setSeats: setTypedSeats,
    maxSeats,
    saveSeats: async () => {
      if (typedSeats === null) return;
      const capacity = Number(typedSeats);
      const problem = capacityProblem(capacity, maxSeats);
      if (problem) {
        setNotice(problem);
        return;
      }
      await act("capacity", async () => {
        await changeSettings({ capacity });
        sent();
        setTypedSeats(null);
      });
    },
  };
}
