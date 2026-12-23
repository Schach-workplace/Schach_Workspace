import { AppState, Platform } from "react-native";
import { RealtimeConnection, type RealtimeSocket } from "../../shared/communication/realtime";
import { client } from "./client";
import { nativeClient, nativeClientHeaders } from "./clientInfo";

// One v2 company socket per company and session (T015), shared by the
// open conversation and the incoming-call host. Native builds send the
// bearer token in the Authorization header; react-native-web uses the
// session cookie. The token is never put in the URL.

export function realtimeURL(company: string) {
  const url = new URL(client.endpoint);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = `/api/companies/${encodeURIComponent(company)}/connect/v2/stream`;
  // T056: the browser preview cannot set WebSocket headers; native can.
  url.search = Platform.OS === "web" ? "?" + new URLSearchParams({ client: nativeClient }).toString() : "";
  url.hash = "";
  return url.href;
}

/**
 * After an attempt failed before its hello: a plain GET of the stream URL answers
 * 404 when this server does not offer v2 (disabled or older). Any other
 * answer or a network error is transient and v2 is retried with backoff.
 */
export async function probeRealtime(company: string, token: string): Promise<"unsupported" | "retry"> {
  const url = new URL(realtimeURL(company));
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  const response = await fetch(
    url.href,
    Platform.OS === "web" ? { credentials: "include" } : { headers: { Authorization: "Bearer " + token, ...nativeClientHeaders() } },
  );
  return response.status === 404 ? "unsupported" : "retry";
}

type HeaderSocket = new (
  url: string,
  protocols?: string[],
  options?: { headers: Record<string, string> },
) => RealtimeSocket;

interface Shared {
  connection: RealtimeConnection;
  refs: number;
  idle?: ReturnType<typeof setTimeout>;
  stopAppState: () => void;
}

/**
 * T025: the device's presence follows the app state: active in the
 * foreground, background otherwise (inactive or backgrounded). The server
 * shows the person online if any of their devices is active.
 */
function followAppState(connection: RealtimeConnection): () => void {
  const report = (state: string) => {
    active = state === "active";
    connection.setPresence({ activity: active ? "active" : "background" });
    tellLive();
  };
  report(AppState.currentState ?? "active");
  const subscription = AppState.addEventListener("change", report);
  return () => subscription.remove();
}

// M2-T04: the connection strip says "Connecting again…" (G-SHELL-C12) when a
// socket that was open is gone. Not for a socket that the app closed itself, a
// server without v2, or a break while the app is in the background: the phone
// closes sockets there, and only one that stays away after the return counts.
let active = true;
let lostTold = false;
const down = new Set<RealtimeConnection>();
const liveListeners = new Set<(state: "lost" | "back") => void>();

function tellLive() {
  const lost = down.size > 0;
  if (lost === lostTold || (lost && !active)) return;
  lostTold = lost;
  for (const listener of [...liveListeners]) listener(lost ? "lost" : "back");
}

function watchLive(connection: RealtimeConnection) {
  let wasOpen = false;
  connection.onStatus((status) => {
    wasOpen ||= status === "open";
    if (wasOpen && !connection.ended && (status === "closed" || status === "connecting")) down.add(connection);
    else down.delete(connection);
    tellLive();
  });
}

/** Hears when the live connection is lost and when it is back. */
export function onLiveConnection(listener: (state: "lost" | "back") => void): () => void {
  liveListeners.add(listener);
  if (lostTold) listener("lost");
  return () => void liveListeners.delete(listener);
}

function end({ connection, stopAppState }: Shared) {
  stopAppState();
  connection.close();
  // A socket that was waiting for its next try has no new status to tell.
  down.delete(connection);
  tellLive();
}

const shared = new Map<string, Shared>();
// Switching rooms releases and re-acquires at once; keep the socket briefly.
const IDLE_CLOSE_MS = 1000;

export interface RealtimeLease {
  connection: RealtimeConnection;
  release(): void;
}

/** Returns null without a session or WebSocket support; callers then poll. */
export function acquireRealtime(company: string): RealtimeLease | null {
  if (typeof WebSocket === "undefined" || !company || !client.endpoint || !client.token) return null;
  // A new sign-in bumps the generation, so a socket never outlives its token.
  const key = `${client.generation}:${company}`;
  let entry = shared.get(key);
  if (!entry || entry.connection.ended) {
    const url = realtimeURL(company);
    const token = client.token;
    const connection = new RealtimeConnection({
      open: () =>
        Platform.OS === "web"
          ? (new WebSocket(url) as unknown as RealtimeSocket)
          : new (WebSocket as unknown as HeaderSocket)(url, undefined, {
              headers: { Authorization: "Bearer " + token, ...nativeClientHeaders() },
            }),
      inbox: true,
      probe: () => probeRealtime(company, token),
    });
    watchLive(connection);
    entry = { connection, refs: 0, stopAppState: followAppState(connection) };
    if (dndByCompany.get(company)) connection.setDnd(true);
    shared.set(key, entry);
  }
  const current = entry;
  if (current.idle) clearTimeout(current.idle);
  current.idle = undefined;
  current.refs++;
  let released = false;
  return {
    connection: current.connection,
    release() {
      if (released) return;
      released = true;
      current.refs--;
      if (current.refs > 0) return;
      current.idle = setTimeout(() => {
        if (current.refs > 0) return;
        end(current);
        if (shared.get(key) === current) shared.delete(key);
      }, IDLE_CLOSE_MS);
    },
  };
}

// T026: the server-held DND setting of the signed-in user per company,
// projected into presence (T025 keeps one DND state; this only mirrors it).
const dndByCompany = new Map<string, boolean>();

export function setRealtimeDnd(company: string, dnd: boolean) {
  if (!company) return;
  dndByCompany.set(company, dnd);
  shared.get(`${client.generation}:${company}`)?.connection.setDnd(dnd);
}

/** Closes every shared socket (sign-out and tests). */
export function resetRealtime() {
  dndByCompany.clear();
  for (const entry of shared.values()) {
    if (entry.idle) clearTimeout(entry.idle);
    end(entry);
  }
  shared.clear();
}
