// M9-T13.1: a call follows its person between the main room of a meeting and the small groups, taken out of
// CallBreakouts.tsx. The server decides where everyone is. This hook reads the place (after a live signal, and
// every few seconds) and connects again when it changed, with the microphone and camera as they were.
// It has the same name, options and answer as the old one: the call engine only needs the new path.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocalParticipant } from "@livekit/react-native";
import {
  BREAKOUT_POLL_MS,
  breakoutPaths,
  isBreakoutNotice,
  parseBreakouts,
  placeChanged,
  secondsLeft,
  type BreakoutView,
} from "../../../../../shared/communication/breakouts";
import { createRejoinBudget, disconnectMayRejoin, parseCallMeeting } from "../../../../../shared/communication/callPermissions";
import { joinNativePlace } from "../../../callPlace";
import { client, NativeApiError } from "../../../client";
import { acquireRealtime } from "../../../realtime";
import { stay } from "../../../ui/theme";
import type { CallConnection } from "../../shell/workspaceTypes";
import { groupErrorText, groupNoticeText } from "./groupWords";

export interface CallMedia {
  audio: boolean;
  video: boolean;
}

const over = (e: unknown) => e instanceof NativeApiError && (e.status === 404 || e.status === 410);

/** Stands inside the room and remembers the microphone and camera of this person across a move. */
export function LocalCallMedia({ onChange }: { onChange: (media: CallMedia) => void }) {
  const { isMicrophoneEnabled: audio, isCameraEnabled: video } = useLocalParticipant();
  useEffect(() => {
    onChange({ audio, video });
  }, [audio, video, onChange]);
  return null;
}

type Kept = { view: BreakoutView | null; told: string; error: string; startWith?: CallMedia };
const NOTHING: Kept = { view: null, told: "", error: "" };

export type CallBreakoutsOptions = {
  company: string;
  device: string;
  connection: CallConnection | null;
  onMove: (next: CallConnection) => void;
  onOver: () => void;
  /** The server refused to let the person join again: onOver was called. */
  onRefused?: (error: unknown) => void;
};

export type CallBreakouts = ReturnType<typeof useCallBreakouts>;

/** Follows the person of the running call. Outside meetings it does nothing. */
export function useCallBreakouts({ company, device, connection, onMove, onOver, onRefused }: CallBreakoutsOptions) {
  const callId = connection?.place ? connection.call.id : "";
  const [budget] = useState(createRejoinBudget);
  const [kept, setKept] = useState({ callId: "", ...NOTHING });
  // Nothing of one call is shown in the next
  if (kept.callId !== callId) setKept({ callId, ...NOTHING });
  const { view, told, error, startWith } = kept.callId === callId ? kept : NOTHING;
  const change = useCallback((part: Partial<Kept>) => setKept((now) => ({ ...now, ...part })), []);
  const [moving, setMoving] = useState(false);
  const latest = useRef({ connection, onMove, onOver, onRefused, device });
  useLayoutEffect(() => {
    latest.current = { connection, onMove, onOver, onRefused, device };
  });
  const busy = useRef(false);
  const media = useRef<CallMedia | undefined>(undefined);
  const remember = useCallback((next: CallMedia) => {
    media.current = next;
  }, []);
  const current = useCallback((id: string) => latest.current.connection?.call.id === id, []);

  /** Connects to where the person is. last: there is no working connection to keep when it fails. */
  const follow = useCallback(
    async (last = false) => {
      const id = latest.current.connection?.call.id;
      if (busy.current || !id) return;
      busy.current = true;
      setMoving(true);
      change({ error: "" });
      try {
        const next = await joinNativePlace(company, latest.current.device, id, () => current(id), { lifecycleReports: true });
        if (!current(id)) return;
        change({ startWith: media.current });
        latest.current.onMove(next);
      } catch (e) {
        if (!current(id)) return;
        if (last || over(e)) {
          latest.current.onOver();
          if (last) latest.current.onRefused?.(e);
        } else change({ error: groupErrorText(e, "You could not be moved. Trying again.") });
      } finally {
        busy.current = false;
        setMoving(false);
      }
    },
    [company, current, change],
  );

  const show = useCallback(
    (next: BreakoutView) => {
      change({ view: next });
      const moved = placeChanged(latest.current.connection?.place ?? undefined, next.me);
      if (moved) void follow();
      return moved;
    },
    [follow, change],
  );
  const check = useCallback(async () => {
    const next = parseBreakouts(await client.requestCall<unknown>(`/companies/${company}${breakoutPaths.forCall(callId)}`));
    return !!next && current(callId) && show(next);
  }, [company, callId, current, show]);

  useEffect(() => {
    if (!callId) {
      media.current = undefined;
      return;
    }
    const read = () => void check().catch(() => undefined); // the next read tries again
    read();
    const timer = setInterval(read, BREAKOUT_POLL_MS);
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const lease = acquireRealtime(company);
    const stop = lease?.connection.onModeration((notice) => {
      if (notice.callId !== callId || !isBreakoutNotice(notice.action)) return;
      change({ told: groupNoticeText(notice.action) });
      clearTimeout(quiet);
      quiet = setTimeout(() => change({ told: "" }), 2 * stay.callNotice);
      read();
    });
    return () => {
      clearInterval(timer);
      clearTimeout(quiet);
      stop?.();
      lease?.release();
    };
  }, [company, callId, check, change]);

  /**
   * A refused token (a host changed what the person may publish) gets a new one, for wherever they are now
   * (T039). Any other end may be a move.
   */
  const disconnected = async (token: string, reason?: number) => {
    if (latest.current.connection?.token !== token || busy.current) return;
    if (parseCallMeeting(latest.current.connection.meeting) && disconnectMayRejoin(reason) && budget.take()) return follow(true);
    if (callId) {
      try {
        if (await check()) return;
      } catch {
        // Unknown: the call ends, as outside meetings
      }
      if (latest.current.connection?.token !== token) return;
    }
    latest.current.onOver();
  };

  return { view, moving, joining: () => busy.current, told, error, show, disconnected, remember: callId ? remember : undefined, startWith };
}

/** The seconds until the rooms close, on the clock of the server. null: no countdown. */
export function useSecondsLeft(view: BreakoutView | null): number | null {
  const [clock, setClock] = useState({ view, passed: 0 });
  useEffect(() => {
    if (!view?.closesAt) return;
    const start = Date.now();
    const timer = setInterval(() => setClock({ view, passed: Date.now() - start }), 1000);
    return () => clearInterval(timer);
  }, [view]);
  return view ? secondsLeft(view, clock.view === view ? clock.passed : 0) : null;
}
