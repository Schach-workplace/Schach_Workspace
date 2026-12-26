// M2-T04.3: gives the rules of connection.ts what the phone and the client
// know, and gives a page its strip and "Try again". All open pages share one
// state, because there is only one internet.
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState, Linking, Platform } from "react-native";
import { client } from "../../client";
import { onLiveConnection } from "../../realtime";
import type { ConnectionStripProps } from "../../ui/ConnectionStrip";
import {
  connectionStep,
  connectionView,
  isAnswer,
  newConnection,
  nextChange,
  type ConnectionEvent,
  type ConnectionView,
  type PhoneNetwork,
} from "./connection";
import type { SavedPage } from "./savedData";
import { useWaitingCount } from "./useWaitingItems";
import { useWorkspace } from "./WorkspaceProvider";

type Read = () => Promise<void>;

let state = newConnection("android");
let view: ConnectionView = { kind: "none" };
let timer: ReturnType<typeof setTimeout> | undefined;
let stop: (() => void) | undefined;
const listeners = new Set<() => void>();
/** "Read again" of every open page. They all read the same data: one is enough. */
const readers = new Map<symbol, Read>();

function show() {
  clearTimeout(timer);
  const now = Date.now();
  const next = connectionView(state, now);
  if (next.kind !== view.kind || next.server !== view.server) {
    view = next;
    for (const listener of [...listeners]) listener();
  }
  const wait = nextChange(state, now);
  timer = wait === null ? undefined : setTimeout(show, wait);
}
function report(event: ConnectionEvent) {
  state = connectionStep(state, event);
  show();
}

function start(): () => void {
  let live = true;
  let phoneNews = 0;
  let network: typeof import("expo-network") | undefined;
  let subscription: { remove: () => void } | undefined;
  state = newConnection(Platform.OS === "ios" ? "ios" : "android");
  view = { kind: "none" };

  const phoneSays = (phone: PhoneNetwork) => {
    if (!live) return;
    phoneNews++;
    const wasOff = state.offSince !== null;
    report({ type: "phone", at: Date.now(), phone });
    // Back again: ask the server now and not at the next poll.
    if (wasOff && state.offSince === null && state.troubleSince !== null)
      void [...readers.values()].at(-1)?.().catch(() => {});
  };
  const askPhone = () => {
    const before = phoneNews;
    void network
      ?.getNetworkStateAsync()
      .then((phone) => {
        // A change that came meanwhile is newer than this answer.
        if (before === phoneNews) phoneSays(phone);
      })
      .catch(() => {});
  };
  // An older build may lack this module; then only the answers count.
  void import("expo-network")
    .then((loaded) => {
      if (!live) return;
      network = loaded;
      subscription = loaded.addNetworkStateListener(phoneSays);
      askPhone();
    })
    .catch(() => {});
  // The phone tells nothing while the app sleeps.
  let leftAt = 0;
  const app = AppState.addEventListener("change", (now) => {
    if (now !== "active") {
      leftAt ||= Date.now();
      return;
    }
    if (leftAt) report({ type: "awake", at: Date.now(), away: Date.now() - leftAt });
    leftAt = 0;
    askPhone();
  });
  client.onContact = ({ status, ms, read }) => {
    const at = Date.now();
    report(isAnswer(status) ? { type: "answer", at, ms, read } : { type: "noAnswer", at });
  };
  const stopLive = onLiveConnection((now) =>
    report({ type: now === "lost" ? "liveLost" : "liveBack", at: Date.now() }),
  );
  return () => {
    live = false;
    clearTimeout(timer);
    stopLive();
    client.onContact = undefined;
    subscription?.remove();
    app.remove();
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  stop ??= start();
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    stop?.();
    stop = undefined;
  };
}
const readView = () => view;

async function tryAgain(read: Read) {
  report({ type: "tryAgain", at: Date.now() });
  try {
    await read();
  } catch {
    // The strip says it.
  }
  // Nothing was asked, or the answer was older than the trouble.
  if (state.trying) report({ type: "noAnswer", at: Date.now() });
}

/** M2-T04.4. Android only: an iPhone lets an app open only its own settings. */
export async function openNetworkSettings() {
  try {
    await Linking.sendIntent("android.settings.WIRELESS_SETTINGS");
  } catch {
    await Linking.openSettings().catch(() => {});
  }
}

export interface Connection {
  /** The props of ui/ConnectionStrip; null: no strip. */
  strip: ConnectionStripProps | null;
  /** Reads the open page again. Never throws. */
  retry: () => Promise<void>;
}

/** @param page the saved data that the page shows, for its time in the strip. */
export function useConnection(page: Exclude<SavedPage, "chat"> = "home"): Connection {
  const { foreground, dataAt, saved, retryCompanyAccess } = useWorkspace();
  const { kind, server } = useSyncExternalStore(subscribe, readView);
  const workKept = useWaitingCount() > 0;
  // The pages share one function, so each page has a key: one that closes must not take it from the others.
  const [key] = useState(() => Symbol("page"));
  useEffect(() => {
    readers.set(key, retryCompanyAccess);
    return () => {
      readers.delete(key);
    };
  }, [key, retryCompanyAccess]);
  const retry = () => tryAgain(retryCompanyAccess);
  if (kind === "none") return { strip: null, retry };
  return {
    strip: {
      state: kind,
      ...(server ? { server } : {}),
      savedAt: foreground ? dataAt : (saved?.[page]?.savedAt ?? null),
      workKept,
      onAction: (action) => void (action === "settings" ? openNetworkSettings() : retry()),
    },
    retry,
  };
}
