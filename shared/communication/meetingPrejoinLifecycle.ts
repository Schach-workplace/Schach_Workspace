import type { LobbyYou } from "./meetingLobby";

/** A terminal response ends this prejoin attempt; locks alone do not. */
export function terminalLobbyText(you: LobbyYou): string {
  if (you.canRequest) return "";
  switch (you.endReason) {
    case "ended":
      return "This meeting has ended.";
    case "cancelled":
      return "This meeting was cancelled.";
    case "removed":
      return "The host removed you from this meeting.";
    default:
      return "Joining is no longer available for this meeting.";
  }
}

export function terminalLobbyError(error: unknown): string {
  const { status, code } = (error ?? {}) as { status?: number; code?: string };
  if (code === "meeting_ended") return "This meeting has ended.";
  if (code === "meeting_cancelled") return "This meeting was cancelled.";
  if (status === 401 || status === 403 || status === 404)
    return "Joining is no longer available for this meeting.";
  return "";
}

/** An absent row or terminal access denial requires no further leave requests. */
export function lobbyAlreadyLeft(error: unknown): boolean {
  const { code, status } = (error ?? {}) as { code?: string; status?: number };
  return (
    status === 401 ||
    status === 403 ||
    status === 404 ||
    code === "lobby_not_active" ||
    code === "meeting_ended" ||
    code === "meeting_cancelled"
  );
}

/**
 * Track the lobby mutations started by one prejoin. Dismissal waits for any
 * pending join/start response before withdrawing the member's seat, even if
 * the component has unmounted. A completed transfer to the call owns the seat.
 */
export function createLobbyWithdrawal() {
  let outstanding = false;
  let joined = false;
  const pending = new Set<Promise<unknown>>();
  let withdrawing: Promise<void> | undefined;

  return {
    request() {
      outstanding = true;
    },
    observe(you: LobbyYou) {
      if (!you.canRequest || !["waiting", "admitted"].includes(you.state))
        outstanding = false;
      else if (you.state === "waiting") outstanding = true;
    },
    joined() {
      joined = true;
      outstanding = false;
    },
    track<T>(run: () => Promise<T>): Promise<T> {
      const work = run();
      pending.add(work);
      return work.finally(() => {
        pending.delete(work);
      });
    },
    withdraw(leave: () => Promise<unknown>): Promise<void> {
      if (withdrawing) return withdrawing;
      withdrawing = (async () => {
        await Promise.allSettled([...pending]);
        if (joined || !outstanding) return;
        try {
          await leave();
        } catch (error) {
          if (!lobbyAlreadyLeft(error)) throw error;
        }
        outstanding = false;
      })().finally(() => {
        withdrawing = undefined;
      });
      return withdrawing;
    },
  };
}
