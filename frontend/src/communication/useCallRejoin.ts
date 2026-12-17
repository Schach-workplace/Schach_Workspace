// T039: joining again with a fresh token when the server no longer accepts
// the one in use (a host changed the person's permissions after it was
// issued). Meeting calls only; a few times a minute at most.
import { useRef } from 'react';
import { createRejoinBudget, disconnectMayRejoin, parseCallMeeting } from '../../../shared/communication/callPermissions';

export function useCallRejoin(
  connection: { meeting?: unknown } | null | undefined,
  /** Gets a fresh token and puts the new connection in place. */
  join: () => Promise<unknown>,
  /** The server refused the fresh token too: the call is over for them. */
  giveUp: (error: unknown) => void,
) {
  const budget = useRef(createRejoinBudget()).current;
  /** Called on a disconnect; true when a new join is under way. */
  return (reason?: number) => {
    if (!parseCallMeeting(connection?.meeting) || !disconnectMayRejoin(reason) || !budget.take()) return false;
    void join().catch(giveUp);
    return true;
  };
}
