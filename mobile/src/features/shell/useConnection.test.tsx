// @vitest-environment happy-dom
// C-SHELL-03: the strip follows the phone and the answers of the server.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ServerContact } from "../../client";
import type { PhoneNetwork } from "./connection";
import { openNetworkSettings, useConnection, type Connection } from "./useConnection";

const env = vi.hoisted(() => ({
  client: {} as { onContact?: (contact: ServerContact) => void },
  phone: (_state: PhoneNetwork) => {},
  live: null as ((state: "lost" | "back") => void) | null,
  network: { type: "WIFI", isConnected: true, isInternetReachable: true } as PhoneNetwork,
  removed: 0,
  waiting: 0,
  workspace: {
    foreground: true,
    dataAt: null as number | null,
    saved: null as Record<string, { savedAt: number } | null> | null,
    retryCompanyAccess: vi.fn(async () => {}),
  },
  sendIntent: vi.fn(async (_action: string) => {}),
  openSettings: vi.fn(async () => {}),
}));
vi.mock("../../client", () => ({ client: env.client }));
vi.mock("../../realtime", () => ({
  onLiveConnection: (listener: (state: "lost" | "back") => void) => {
    env.live = listener;
    return () => {
      env.live = null;
    };
  },
}));
vi.mock("./WorkspaceProvider", () => ({ useWorkspace: () => env.workspace }));
vi.mock("./useWaitingItems", () => ({ useWaitingCount: () => env.waiting }));
vi.mock("expo-network", () => ({
  getNetworkStateAsync: async () => env.network,
  addNetworkStateListener: (listener: (state: PhoneNetwork) => void) => {
    env.phone = listener;
    return { remove: () => void env.removed++ };
  },
}));
vi.mock("react-native", () => ({
  AppState: { addEventListener: () => ({ remove() {} }) },
  Linking: { sendIntent: env.sendIntent, openSettings: env.openSettings },
  Platform: { OS: "android" },
}));

const pages: Record<string, Connection> = {};
function Page({ name, page }: { name: string; page?: "home" | "tasks" }) {
  const connection = useConnection(page);
  useLayoutEffect(() => {
    pages[name] = connection;
  });
  return null;
}

let root: Root;
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const contact = (status: number) => act(async () => env.client.onContact?.({ status, ms: 50, read: true }));
const phone = (state: PhoneNetwork) => act(async () => env.phone(state));
const strip = () => pages.home.strip;

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  env.removed = 0;
  env.waiting = 0;
  Object.assign(env.workspace, { foreground: true, dataAt: 1000, saved: null });
  env.workspace.retryCompanyAccess.mockReset().mockResolvedValue(undefined);
  root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <>
        <Page name="home" />
        <Page name="tasks" page="tasks" />
      </>,
    ),
  );
  await act(async () => {
    await vi.dynamicImportSettled();
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.clearAllMocks();
});

it("says nothing while all is well, and nothing about a short break", async () => {
  await contact(200);
  await wait(10_000);
  expect(strip()).toBeNull();
  await contact(0);
  await wait(2900);
  expect(strip()).toBeNull();
  await contact(200);
  await wait(10_000);
  expect(strip()).toBeNull();
});

it("shows no internet after 3 seconds with the time of the data, on every page", async () => {
  await phone({ type: "NONE", isConnected: false });
  env.waiting = 1;
  await wait(3000);
  expect(strip()).toMatchObject({ state: "off", savedAt: 1000, workKept: true });
  expect(strip()?.server).toBeUndefined();
  expect(pages.tasks.strip?.state).toBe("off");
});

it("blames the server and not the internet when the phone is connected", async () => {
  await contact(503);
  await wait(3000);
  expect(strip()).toMatchObject({ state: "off", server: true, workKept: false });
});

it("counts a refusal as an answer", async () => {
  await contact(403);
  await wait(3000);
  expect(strip()).toBeNull();
});

// G-SHELL-C12
it("shows Connecting again while the live connection is lost, and then Back online", async () => {
  await act(async () => env.live?.("lost"));
  await wait(2900);
  expect(strip()).toBeNull();
  await wait(100);
  expect(strip()?.state).toBe("trying");
  await act(async () => env.live?.("back"));
  expect(strip()?.state).toBe("back");
  await wait(3000);
  expect(strip()).toBeNull();
});

it("gives the time of the saved page while the access is not checked", async () => {
  Object.assign(env.workspace, { foreground: false, dataAt: null, saved: { home: { savedAt: 500 }, tasks: null } });
  await contact(0);
  await wait(3000);
  expect(strip()?.savedAt).toBe(500);
  expect(pages.tasks.strip?.savedAt).toBeNull();
});

it("asks the server once when the phone is connected again, then says Back online", async () => {
  await phone({ type: "NONE", isConnected: false });
  await wait(3000);
  await phone({ type: "WIFI", isConnected: true, isInternetReachable: true });
  expect(strip()?.state).toBe("trying");
  expect(env.workspace.retryCompanyAccess).toHaveBeenCalledOnce();
  await contact(200);
  expect(strip()?.state).toBe("back");
  await wait(3000);
  expect(strip()).toBeNull();
});

it("still asks the server when another page has closed", async () => {
  await act(async () => root.render(<Page name="home" />));
  await phone({ type: "NONE", isConnected: false });
  await wait(3000);
  await phone({ type: "WIFI", isConnected: true, isInternetReachable: true });
  expect(env.workspace.retryCompanyAccess).toHaveBeenCalledOnce();
});

it("tries again on a tap and says for at least a second that it does", async () => {
  await contact(0);
  await wait(3000);
  // No answer again.
  env.workspace.retryCompanyAccess.mockRejectedValueOnce(new Error("Company server is unavailable."));
  await act(async () => strip()?.onAction?.("tryAgain"));
  expect(env.workspace.retryCompanyAccess).toHaveBeenCalledOnce();
  expect(strip()?.state).toBe("trying");
  await wait(1000);
  expect(strip()?.state).toBe("off");

  env.workspace.retryCompanyAccess.mockImplementationOnce(async () => env.client.onContact?.({ status: 200, ms: 50, read: true }));
  await act(async () => pages.home.retry());
  expect(strip()?.state).toBe("back");
});

it("opens the network settings of the phone, or the settings of the app", async () => {
  await contact(0);
  await wait(3000);
  await act(async () => strip()?.onAction?.("settings"));
  expect(env.sendIntent).toHaveBeenCalledWith("android.settings.WIRELESS_SETTINGS");
  expect(env.openSettings).not.toHaveBeenCalled();
  env.sendIntent.mockRejectedValueOnce(new Error("No such page"));
  await openNetworkSettings();
  expect(env.openSettings).toHaveBeenCalledOnce();
});

it("stops listening with the last page and starts without the old trouble", async () => {
  await contact(0);
  await wait(3000);
  await act(async () => root.render(<Page name="home" />));
  expect(env.client.onContact).toBeDefined();
  await act(async () => root.render(null));
  expect(env.client.onContact).toBeUndefined();
  expect(env.live).toBeNull();
  expect(env.removed).toBe(1);
  await act(async () => root.render(<Page name="home" />));
  expect(strip()).toBeNull();
});
