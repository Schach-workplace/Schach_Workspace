// @vitest-environment happy-dom
// U-SHELL-01: old pages read the app data through Workspace.tsx, new pages from
// the shell folder. Both must be one provider with one state.
import { useLayoutEffect, act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as old from "../../Workspace";
import { WorkspaceProvider, useWorkspace } from "./WorkspaceProvider";
import { client, NativeApiError } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";
import type { OfflineVault } from "../../../../shared/communication/offlineVault";
import {
  capabilityKey,
  clearMessageCapabilities,
  rememberMessageCapabilities,
} from "../../../../shared/communication/messageCapabilities";
import { SAVED_DATA_DAYS_MS, savedData } from "./savedData";

const env = vi.hoisted(() => ({
  state: (_s: string) => {},
  recovered: 0,
  secure: new Map<string, string>(),
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => env.secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void env.secure.set(key, value),
  deleteItemAsync: async (key: string) => void env.secure.delete(key),
}));
// The tests give the store a vault themselves; the phone parts do not exist here.
vi.mock("./savedData", async (original) => ({
  ...(await original<typeof import("./savedData")>()),
  configureSavedData: async () => {},
}));
vi.mock("../../capture", () => ({
  setCaptureContext: () => {},
  clearCaptures: () => {},
  recoverCamera: async () => {
    env.recovered++;
    return null;
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: any) => createElement("div", {}, children),
}));
vi.mock("expo-router", () => ({ router: { push: vi.fn() } }));
vi.mock("expo-notifications", () => ({
  getLastNotificationResponseAsync: async () => null,
  addNotificationReceivedListener: () => ({ remove() {} }),
  addNotificationResponseReceivedListener: () => ({ remove() {} }),
  addPushTokenListener: () => ({ remove() {} }),
  setNotificationHandler: () => {},
  getPermissionsAsync: async () => ({ granted: false }),
}));
vi.mock("react-native", () => ({
  AppState: {
    currentState: "active",
    addEventListener: (_e: string, fn: (s: string) => void) => {
      env.state = fn;
      return { remove() {} };
    },
  },
  Platform: { OS: "android" },
  StyleSheet: { create: (s: any) => s },
  View: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  Button: () => null,
  ScrollView: ({ children }: any) => createElement("div", {}, children),
}));

let oldPage: ReturnType<typeof old.useWorkspace>;
let newPage: ReturnType<typeof useWorkspace>;
function OldPage() {
  const current = old.useWorkspace();
  useLayoutEffect(() => {
    oldPage = current;
  });
  return null;
}
function NewPage() {
  const current = useWorkspace();
  useLayoutEffect(() => {
    newPage = current;
  });
  return null;
}

let title = "";
let events: { eventId: string; conversationId: string; read: boolean; kind: string }[] = [];
let companies: { id: string; name: string }[] = [];
let basis = "";
/** The session answer waits for this: the time in which the access is checked. */
let sessionGate: Promise<void> = Promise.resolve();
let root: Root;
const bootstraps = () =>
  vi.mocked(client.request).mock.calls.filter(([path]) => path === "/companies/c/bootstrap").length;

/** What lies on the phone. `reads` can hold a read back. */
const files = new Map<string, string>();
let reads: Promise<void> = Promise.resolve();
const vault: OfflineVault = {
  read: async (name) => {
    await reads;
    return files.get(name) ?? null;
  },
  write: async (name, value) => void files.set(name, value),
  remove: async (name) => void files.delete(name),
  wipe: async () => files.clear(),
};

async function mount() {
  root = createRoot(document.createElement("div"));
  // The app mounts the provider through the old path until M12.
  await act(async () =>
    root.render(
      <old.WorkspaceProvider>
        <OldPage />
        <NewPage />
      </old.WorkspaceProvider>,
    ),
  );
}

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  title = "First title";
  events = [];
  companies = [{ id: "c", name: "Company" }];
  basis = "basis";
  sessionGate = Promise.resolve();
  reads = Promise.resolve();
  files.clear();
  savedData.configure(vault);
  env.recovered = 0;
  env.secure.clear();
  client.token = "token";
  vi.spyOn(client, "restore").mockResolvedValue();
  vi.spyOn(client, "request").mockImplementation(async (path: string) => {
    if (path === "/auth/session") {
      await sessionGate;
      return { user: { id: "u", name: "User" }, companies } as any;
    }
    if (path === "/devices") return { id: "device" } as any;
    if (path.endsWith("/bootstrap"))
      return {
        readBasis: basis,
        me: { id: "u", name: "User", role: "member" },
        people: [],
        tasks: [],
        expenses: [],
        company: { id: path.split("/")[2], timezone: "Asia/Kolkata" },
      } as any;
    if (path.endsWith("/inbox")) return { events } as any;
    if (path.includes("/conversations"))
      return { conversations: [{ id: "room", title, kind: "channel" }], cursor: "", hasMore: false } as any;
    return {
      tasks: [{ id: "t", title, status: "in_progress" }],
      expenses: [{ id: "e", title: "Cement", amountMinor: 987654 }],
      cursor: "",
      hasMore: false,
    } as any;
  });
  await mount();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.useRealTimers();
  clearAllDrafts();
  clearMessageCapabilities();
  await savedData.reset();
  client.token = "";
  client.clearGeneration();
});

it("gives old and new pages one provider, the same data and the same updates", async () => {
  expect(old.WorkspaceProvider).toBe(WorkspaceProvider);
  expect(old.useWorkspace).toBe(useWorkspace);
  expect(newPage.work?.tasks[0]?.title).toBe("First title");
  expect(newPage).toBe(oldPage);

  await act(async () => newPage.select("room"));
  expect(oldPage.selected).toBe("room");
  await act(async () => oldPage.setError("Could not save."));
  expect(newPage.error).toBe("Could not save.");
  expect(newPage).toBe(oldPage);
});

it("reads the data again every 15 seconds for both pages", async () => {
  const before = bootstraps();
  title = "Second title";
  await act(async () => {
    await vi.advanceTimersByTimeAsync(14_999);
  });
  expect(bootstraps()).toBe(before);
  expect(newPage.work?.tasks[0]?.title).toBe("First title");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(bootstraps()).toBe(before + 1);
  expect(oldPage.work?.tasks[0]?.title).toBe("Second title");
  expect(newPage.work?.tasks[0]?.title).toBe("Second title");
  expect(newPage.conversations[0]?.title).toBe("Second title");

  title = "Third title";
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000);
  });
  expect(bootstraps()).toBe(before + 2);
  expect(newPage.work?.tasks[0]?.title).toBe("Third title");
  expect(newPage).toBe(oldPage);
});

it("reads all data again for both pages when a refresh finds a new event", async () => {
  const before = bootstraps();
  const records = oldPage.recordEpoch;
  title = "Changed by another person";
  events = [{ eventId: "e1", conversationId: "room", read: false, kind: "work_linked" }];
  // An inbox-only refresh keeps the tasks. The work event in it asks for the rest.
  await act(async () => oldPage.refresh("attention"));
  expect(bootstraps()).toBe(before + 2);
  expect(newPage.inbox.map((event) => event.eventId)).toEqual(["e1"]);
  expect(newPage.work?.tasks[0]?.title).toBe("Changed by another person");
  expect(newPage.recordEpoch).toBe(records + 1);
  expect(newPage).toBe(oldPage);

  // The same event does not count twice.
  await act(async () => newPage.refresh("attention"));
  expect(bootstraps()).toBe(before + 3);
  expect(oldPage.recordEpoch).toBe(records + 1);
});

it("keeps a running call and asks for the interrupted photo after Android returns to the app", async () => {
  const call = { token: "fixture", url: "wss://fixture.invalid", call: { id: "call", kind: "audio", version: 1 } };
  await act(async () => oldPage.setCall(call));
  expect(newPage.call).toBe(call);
  await act(async () => env.state("background"));
  expect(newPage.work).toBeNull();
  expect(newPage.call).toBe(call);
  expect(env.recovered).toBe(0);
  await act(async () => env.state("active"));
  await vi.waitFor(() => expect(env.recovered).toBe(1));
  expect(oldPage.foreground).toBe(true);
  expect(oldPage.call).toBe(call);
  expect(newPage.call).toBe(call);
});

/** Lets everything that waits for no time finish. */
const settle = async () => {
  for (let i = 0; i < 5; i++)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
};
const nextPoll = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000);
  });
  await settle();
};
/** The answer of connect/v2/capabilities, which useOfflineQueue asks for. */
const serverAllows = (offlineStorage: "device" | "memory") =>
  rememberMessageCapabilities(capabilityKey({ serverOrigin: client.endpoint, companyId: "c", userId: "u" }), {
    messageFormats: [],
    offlineStorage,
  });
const goTo = async (state: "background" | "active") => {
  await act(async () => env.state(state));
  await settle();
};
function gate() {
  let open!: () => void;
  const closed = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { closed, open };
}

const sessionReads = () =>
  vi.mocked(client.request).mock.calls.filter(([path]) => path === "/auth/session").length;
/** The app starts and the server does not answer. */
async function startWithoutInternet() {
  await act(async () => root.unmount());
  const noAnswer = Promise.reject(new NativeApiError(0, "network", "No answer."));
  noAnswer.catch(() => {});
  sessionGate = noAnswer;
  await mount();
  await settle();
}

// Try again of the opening screen
it("opens the session and the company with restore() after a start without internet", async () => {
  await startWithoutInternet();
  expect(newPage.session).toBeNull();
  expect(newPage.company).toBe("");
  expect(newPage.restoring).toBe(false);
  expect(newPage.error).toBe("No answer.");

  // Still no internet: it can be pressed again.
  await act(async () => newPage.restore());
  expect(newPage.session).toBeNull();
  expect(newPage.error).toBe("No answer.");

  const before = sessionReads();
  const answer = gate();
  sessionGate = answer.closed;
  await act(async () => {
    const first = newPage.restore();
    const second = newPage.restore();
    answer.open();
    await Promise.all([first, second]);
  });
  await settle();
  expect(sessionReads()).toBe(before + 1);
  expect(newPage.session?.user.id).toBe("u");
  expect(newPage.company).toBe("c");
  expect(newPage.work?.company.id).toBe("c");
  expect(newPage.error).toBe("");
});

it("does not open anything when the answer of restore() comes after the app went to the back", async () => {
  await startWithoutInternet();
  const answer = gate();
  sessionGate = answer.closed;
  let run!: Promise<void>;
  await act(async () => {
    run = newPage.restore();
  });
  await goTo("background");
  answer.open();
  await act(async () => run);
  await settle();
  expect(newPage.session).toBeNull();
  expect(newPage.company).toBe("");
});

// C-SHELL-04 (M2-T05.4): saved data at once, the access checked behind it.
it("shows the saved data with its time after the return, until the server has answered", async () => {
  serverAllows("device");
  const savedAt = Date.now() + 15_000;
  await nextPoll();
  expect(newPage.dataAt).toBe(savedAt);
  expect(files.size).toBeGreaterThan(0);
  // Never money.
  expect([...files.values()].join()).not.toContain("987654");

  await goTo("background");
  expect(newPage.saved).toBeNull();
  title = "Changed meanwhile";
  const check = gate();
  sessionGate = check.closed;
  await goTo("active");
  expect(newPage.saved?.home.data.company.id).toBe("c");
  expect(newPage.saved?.home.savedAt).toBe(savedAt);
  expect(newPage.saved?.tasks?.data.rows.map((task) => task.title)).toEqual(["First title"]);
  expect(newPage.saved?.chats?.data.rows.map((chat) => chat.id)).toEqual(["room"]);
  // Not checked yet: nothing counts as fresh and nothing can be changed.
  expect(newPage.work).toBeNull();
  expect(newPage.foreground).toBe(false);

  check.open();
  await settle();
  expect(newPage.saved).toBeNull();
  expect(newPage.foreground).toBe(true);
  expect(newPage.work?.tasks[0]?.title).toBe("Changed meanwhile");
});

it("shows nothing after 7 days without contact", async () => {
  serverAllows("device");
  await nextPoll();
  await goTo("background");
  vi.setSystemTime(Date.now() + SAVED_DATA_DAYS_MS);
  const check = gate();
  sessionGate = check.closed;
  await goTo("active");
  expect(newPage.saved).toBeNull();
  check.open();
  await settle();
  expect(newPage.foreground).toBe(true);
});

// D-SHELL-01: the app was closed and starts again.
/** The app starts and the answer about the session waits. */
async function startWhileChecking(answer: Promise<void>) {
  answer.catch(() => {});
  sessionGate = answer;
  await act(async () => root.unmount());
  await mount();
  await settle();
}

it("shows the saved data after a start without internet and checks the access at the next contact", async () => {
  serverAllows("device");
  await nextPoll();
  vi.mocked(client.request).mockClear();
  await startWithoutInternet();
  expect(newPage.session).toEqual({ user: { id: "u", name: "User" }, companies: [{ id: "c", name: "" }] });
  expect(newPage.company).toBe("c");
  expect(newPage.restoring).toBe(false);
  expect(newPage.saved?.tasks?.data.rows.map((task) => task.title)).toEqual(["First title"]);
  // Not checked yet: read only, and the server is asked for nothing but the session.
  expect(newPage.work).toBeNull();
  expect(newPage.foreground).toBe(false);
  expect(new Set(vi.mocked(client.request).mock.calls.map(([path]) => path))).toEqual(new Set(["/auth/session"]));

  sessionGate = Promise.resolve();
  title = "Changed meanwhile";
  await nextPoll();
  expect(newPage.saved).toBeNull();
  expect(newPage.foreground).toBe(true);
  expect(newPage.session?.companies[0]?.name).toBe("Company");
  expect(newPage.work?.tasks[0]?.title).toBe("Changed meanwhile");
});

it("reads the data at once when the check behind the saved data is done", async () => {
  serverAllows("device");
  await nextPoll();
  const check = gate();
  await startWhileChecking(check.closed);
  expect(newPage.saved).not.toBeNull();
  check.open();
  await settle();
  expect(newPage.saved).toBeNull();
  expect(newPage.work?.tasks[0]?.title).toBe("First title");
});

it("deletes the saved data when the server refuses the session after the start", async () => {
  serverAllows("device");
  await nextPoll();
  const check = gate();
  await startWhileChecking(
    check.closed.then(() => {
      throw new NativeApiError(401, "unauthorized", "Sign in again.");
    }),
  );
  expect(newPage.saved).not.toBeNull();
  check.open();
  await settle();
  expect(newPage.session).toBeNull();
  expect(newPage.saved).toBeNull();
  expect(files.size).toBe(0);
});

it("clears the saved company after the start when the person is not in it any more", async () => {
  serverAllows("device");
  await nextPoll();
  const check = gate();
  await startWhileChecking(check.closed);
  expect(newPage.company).toBe("c");
  companies = [{ id: "d", name: "Second" }];
  title = "Second company";
  check.open();
  await settle();
  expect(newPage.company).toBe("d");
  expect(newPage.saved).toBeNull();
  expect([...files.values()].join()).not.toContain("First title");
});

it("shows no saved data of another session after a start without internet", async () => {
  serverAllows("device");
  await nextPoll();
  client.token = "another token";
  await startWithoutInternet();
  expect(newPage.session).toBeNull();
  expect(newPage.saved).toBeNull();
});

it("saves about once a minute and not at every poll", async () => {
  serverAllows("device");
  await nextPoll();
  const save = vi.spyOn(savedData, "save");
  for (let i = 0; i < 3; i++) await nextPoll();
  expect(save).not.toHaveBeenCalled();
  await nextPoll();
  expect(save.mock.calls.map(([page]) => page)).toEqual(["home", "tasks", "chats"]);
});

it("writes nothing before the server allows it, and deletes everything when it does not", async () => {
  await nextPoll();
  expect(files.size).toBe(0);
  serverAllows("device");
  await nextPoll();
  expect(files.size).toBeGreaterThan(0);
  serverAllows("memory");
  await nextPoll();
  expect(files.size).toBe(0);
});

it("leaves nothing after sign-out, also when the phone reads slowly", async () => {
  serverAllows("device");
  await nextPoll();
  await goTo("background");
  vi.spyOn(client, "logout").mockImplementation(async () => {
    client.token = "";
    return { confirmed: true };
  });
  const slowPhone = gate();
  reads = slowPhone.closed;
  sessionGate = gate().closed;
  await goTo("active");
  expect(newPage.saved).toBeNull();
  await act(async () => newPage.signOut());
  slowPhone.open();
  await settle();
  expect(newPage.session).toBeNull();
  expect(newPage.saved).toBeNull();
  expect(newPage.dataAt).toBeNull();
  expect(files.size).toBe(0);
});

// M2-T05.5
it("counts a change of the rights once, after the new data is there", async () => {
  serverAllows("device");
  await nextPoll();
  expect(newPage.accessChange).toBe(0);
  basis = "another basis";
  title = "What I may see now";
  await nextPoll();
  expect(newPage.accessChange).toBe(1);
  expect(newPage.work?.tasks[0]?.title).toBe("What I may see now");
  // Nothing of the old rights stays on the phone.
  expect([...files.values()].join()).not.toContain("First title");
  await nextPoll();
  expect(newPage.accessChange).toBe(1);
});

// M2-T07.1
it("opens the last company again after a restart, and the first one when it is gone", async () => {
  expect(newPage.company).toBe("c");
  companies = [{ id: "c", name: "Company" }, { id: "d", name: "Second" }];
  await act(async () => newPage.reloadSession());
  await act(async () => newPage.switchCompany("d"));
  await settle();
  expect(newPage.company).toBe("d");

  await act(async () => root.unmount());
  await mount();
  await settle();
  expect(newPage.company).toBe("d");
  expect(newPage.work?.company.id).toBe("d");

  await act(async () => root.unmount());
  companies = [{ id: "c", name: "Company" }];
  await mount();
  await settle();
  expect(newPage.company).toBe("c");
});

it("opens the last company of the person who signs in", async () => {
  vi.spyOn(client, "logout").mockResolvedValue({ confirmed: true });
  await act(async () => newPage.signOut());
  env.secure.set("schach.company.u", "d");
  companies = [{ id: "c", name: "Company" }, { id: "d", name: "Second" }];
  vi.spyOn(client, "login").mockImplementation(async () => {
    client.token = "second";
    return { user: { id: "u", name: "User" }, companies } as any;
  });
  await act(async () => newPage.signIn("https://fixture.test", "u@example.test", "password", "", ""));
  await settle();
  expect(newPage.company).toBe("d");
  expect(newPage.signInReason).toBeNull();
});

// M2-T09.3
it("tells the sign-in page why it opened", async () => {
  expect(newPage.signInReason).toBeNull();
  await act(async () => client.onPolicyChange?.(401));
  expect(newPage.session).toBeNull();
  expect(newPage.signInReason).toBe("session_ended");

  const login = vi.spyOn(client, "login").mockImplementation(async () => {
    client.token = "second";
    return { user: { id: "u", name: "User" }, companies } as any;
  });
  const signIn = () => newPage.signIn("https://fixture.test", "u@example.test", "password", "", "");
  await act(async () => signIn());
  await settle();
  expect(newPage.signInReason).toBeNull();

  vi.spyOn(client, "logout").mockResolvedValue({ confirmed: false });
  await act(async () => newPage.signOut());
  expect(newPage.signInReason).toBe("server_not_told");

  await act(async () => signIn());
  await settle();
  vi.mocked(client.logout).mockResolvedValue({ confirmed: true });
  await act(async () => newPage.signOut());
  expect(newPage.signInReason).toBeNull();

  // A wrong password is also a 401, but no session has ended.
  login.mockImplementation(async () => {
    client.onPolicyChange?.(401);
    throw new Error("Wrong email or password.");
  });
  await act(async () => {
    await expect(signIn()).rejects.toThrow("Wrong email or password.");
  });
  expect(newPage.signInReason).toBeNull();
});

// M2-T03.3
it("keeps errors of actions apart from errors of the background reading", async () => {
  await act(async () => newPage.setError("Could not save."));
  expect(oldPage.error).toBe("Could not save.");
  expect(newPage.actionError).toBe("Could not save.");
  // The card has shown it. The old pages keep theirs until the person closes it.
  await act(async () => newPage.clearActionError());
  expect(newPage.actionError).toBe("");
  expect(oldPage.error).toBe("Could not save.");
  await act(async () => oldPage.setError(""));

  await act(async () => newPage.switchCompany("not-mine"));
  expect(newPage.actionError).toBe("Company unavailable.");
  // An old page closes its own error only if it is still that one.
  await act(async () => oldPage.setError((current) => (current === "Company unavailable." ? "" : current)));
  expect(newPage.actionError).toBe("");
  expect(oldPage.error).toBe("");

  const answers = vi.mocked(client.request).getMockImplementation()!;
  vi.mocked(client.request).mockRejectedValue(new NativeApiError(0, "network", "No answer."));
  await nextPoll();
  expect(oldPage.error).toBe("No answer.");
  expect(newPage.actionError).toBe("");
  await goTo("background");
  await goTo("active");
  expect(oldPage.error).toBe("No answer.");
  expect(newPage.actionError).toBe("");

  vi.mocked(client.request).mockImplementation(answers);
  await nextPoll();
  await nextPoll();
  expect(oldPage.error).toBe("");
  expect(newPage.actionError).toBe("");
});

// The opening waits as long as there is a token with an error. A refused session must not look like no internet.
it.each([401, 403, 404])("goes to Sign in when the server refuses the session with %i at the start", async (status) => {
  await act(async () => root.unmount());
  // The real client: only the network is made up.
  vi.mocked(client.request).mockRestore();
  client.token = "old";
  client.endpoint = "https://fixture.test";
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: false,
    status,
    json: async () => ({ error: { code: "refused", message: "Refused." } }),
  })));
  try {
    await mount();
    await settle();
    expect(newPage.session).toBeNull();
    expect(newPage.restoring).toBe(false);
    expect(client.token).toBe("");
    expect(newPage.signInReason).toBe("session_ended");
  } finally {
    client.endpoint = "";
    vi.unstubAllGlobals();
  }
});
