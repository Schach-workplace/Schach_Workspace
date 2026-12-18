// Huddles and persistent voice rooms on the native client (Connect 2.0 T034).
// The shapes, badge, roster summary and join flow are shared with the web
// client (shared/communication/huddles.ts); this module adds the native data
// seam: reading the room's huddle state, refreshing it on call hints and a
// slow poll while somebody is in it, and joining through the T028 token path.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { client } from "./client";
import { acquireRealtime } from "./realtime";
import { CALL_GONE_CODES } from "../../shared/communication/callLifecycle";
import { isCallEventKind } from "../../shared/communication/events";
import {
  joinHuddle,
  type HuddleJoinOptions,
  type HuddleStart,
  type HuddleState,
} from "../../shared/communication/huddles";

/** The slow poll while a session is occupied (hints are the fast path). */
export const HUDDLE_REFRESH_MS = 15000;

export type HuddleRequest = <T>(path: string, method?: string, body?: unknown) => Promise<T>;

export function huddlePath(company: string, conversation: string) {
  return `/companies/${company}/conversations/${conversation}/huddle`;
}

/**
 * The server's huddle state, read defensively: an older server (no huddle
 * endpoint) or a malformed answer offers nothing (fail closed).
 */
export function normalizeHuddle(raw: Partial<HuddleState> | null | undefined): HuddleState {
  const session = raw?.session && Array.isArray(raw.session.roster) && raw.session.call?.id ? raw.session : null;
  return {
    voiceRoom: raw?.voiceRoom && raw.voiceRoom.id ? raw.voiceRoom : null,
    session,
    canJoin: raw?.canJoin === true,
    canManage: raw?.canManage === true,
  };
}

/** Somebody is in the active session: the slow poll keeps the roster fresh. */
export function huddleOccupied(state: HuddleState | null | undefined) {
  return !!state?.session && state.session.occupied > 0;
}

/** Error codes meaning the call is gone for this device (T028). */
export function isCallGone(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && CALL_GONE_CODES.includes(code);
}

/**
 * Joins the room's session (creating it for the first joiner) and returns
 * the T028 connection: POST .../huddle, then `token`, which takes this
 * device's reservation with lifecycle reports (connectNativeCall). Nobody is
 * rung.
 */
export async function joinNativeHuddle<T>(
  request: HuddleRequest,
  company: string,
  conversation: string,
  deviceId: string,
  options: HuddleJoinOptions,
  // T043: stage is true for a stage session (connectNativeCall declares it).
  token: (callId: string, kind: string, stage: boolean) => Promise<T>,
) {
  const kinds = new Map<string, string>();
  return joinHuddle<T>(
    {
      start: async (body) => {
        const started = await request<HuddleStart>(huddlePath(company, conversation), "POST", body);
        kinds.set(started.call.id, started.call.kind);
        return started;
      },
      token: (callId, body) => token(callId, kinds.get(callId) ?? options.kind ?? "audio", body.stage === true),
    },
    deviceId,
    options,
    isCallGone,
  );
}

/**
 * The room's huddle state while `active` (the view is focused and in the
 * foreground). It reloads on call hints for the room (call_session_changed
 * included) and on `refresh` changes, and polls slowly only while the
 * session is occupied. Reads are keyed by sign-in generation, company and
 * room, so a previous scope's roster is never shown.
 */
export function useHuddle(company: string, conversation: string, active: boolean, refresh: unknown = undefined) {
  const key = `${client.generation}|${company}|${conversation}`;
  const [read, setRead] = useState<{ key: string; state: HuddleState | null }>({ key: "", state: null });
  const sequence = useRef(0);
  const enabled = active && !!company && !!conversation;
  async function load() {
    if (!enabled) return;
    const mine = ++sequence.current;
    const generation = client.generation;
    const scope = key;
    try {
      const raw = await client.request<Partial<HuddleState>>(huddlePath(company, conversation));
      if (mine === sequence.current && generation === client.generation) setRead({ key: scope, state: normalizeHuddle(raw) });
    } catch {
      // Not readable (or an older server): show nothing.
      if (mine === sequence.current && generation === client.generation) setRead({ key: scope, state: null });
    }
  }
  const loadEvent = useEffectEvent(load);
  useEffect(() => {
    if (!enabled) return;
    void loadEvent();
    const lease = acquireRealtime(company);
    const stop = lease?.connection.onHint((hint) => {
      if (
        hint.kind === "refetch_required" ||
        (isCallEventKind(hint.eventKind ?? "") && (!hint.conversationId || hint.conversationId === conversation))
      )
        void loadEvent();
    });
    return () => {
      sequence.current++;
      stop?.();
      lease?.release();
    };
  }, [enabled, company, conversation, key, refresh]);
  const state = read.key === key ? read.state : null;
  const occupied = enabled && huddleOccupied(state);
  useEffect(() => {
    if (!occupied) return;
    const timer = setInterval(() => void loadEvent(), HUDDLE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [occupied, key]);
  return { state, reload: load };
}
