// @vitest-environment happy-dom
// U-SHELL-01: every page reads the app data from
// one provider with one state.
import { useLayoutEffect, act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorkspaceProvider, useWorkspace } from "./WorkspaceProvider";
import { client, NativeApiError } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";
import type { OfflineVault } from "../../../../shared/communication/offlineVault";
import {
  capabilityKey,
  clearMessageCapabilities,
  rememberMessageCapabilities,
} from "../../../../shared/communication/messageCapabilities";
import { offlineStore } from "../../../../shared/communication/offline";
import { AWAY_LIMIT_MS } from "../../../../shared/awayTime";
import { SAVED_DATA_DAYS_MS, savedData } from "./savedData";
import { askSystem } from "./systemQuestion";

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

let otherPage: ReturnType<typeof useWorkspace>;
let newPage: ReturnType<typeof useWorkspace>;
function OtherPage() {
  const current = useWorkspace();
  useLayoutEffect(() => {
    otherPage = current;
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
let role = "member";
/** The number of the company that goes up with each change of rights */
let epoch = 1;
let people: { id: string; role: string; managerId: string; title: string }[] = [];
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
  await act(async () =>
    root.render(
      <WorkspaceProvider>
        <OtherPage />
        <NewPage />
      </WorkspaceProvider>,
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
  role = "member";
  epoch = 1;
  people = [];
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
        me: { id: "u", name: "User", role, companyPermissionEpoch: epoch },
        people,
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

it("gives two pages the same data and the same updates", async () => {
  expect(newPage.work?.tasks[0]?.title).toBe("First title");
  expect(newPage).toBe(otherPage);

  await act(async () => newPage.select("room"));
  expect(otherPage.selected).toBe("room");
  await act(async () => otherPage.setError("Could not save."));
  expect(newPage.error).toBe("Could not save.");
  expect(newPage).toBe(otherPage);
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
  expect(otherPage.work?.tasks[0]?.title).toBe("Second title");
  expect(newPage.work?.tasks[0]?.title).toBe("Second title");
  expect(newPage.conversations[0]?.title).toBe("Second title");

  title = "Third title";
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000);
  });
  expect(bootstraps()).toBe(before + 2);
  expect(newPage.work?.tasks[0]?.title).toBe("Third title");
  expect(newPage).toBe(otherPage);
});

it("reads all data again for both pages when a refresh finds a new event", async () => {
  const before = bootstraps();
  const records = otherPage.recordEpoch;
  title = "Changed by another person";
  events = [{ eventId: "e1", conversationId: "room", read: false, kind: "work_linked" }];
  // An inbox-only refresh keeps the tasks. The work event in it asks for the rest.
  await act(async () => otherPage.refresh("attention"));
  expect(bootstraps()).toBe(before + 2);
  expect(newPage.inbox.map((event) => event.eventId)).toEqual(["e1"]);
  expect(newPage.work?.tasks[0]?.title).toBe("Changed by another person");
  expect(newPage.recordEpoch).toBe(records + 1);
  expect(newPage).toBe(otherPage);

  // The same event does not count twice.
  await act(async () => newPage.refresh("attention"));
  expect(bootstraps()).toBe(before + 3);
  expect(otherPage.recordEpoch).toBe(records + 1);
});

it("keeps a running call and asks for the interrupted photo after Android returns to the app", async () => {
  const call = { token: "fixture", url: "wss://fixture.invalid", call: { id: "call", kind: "audio", version: 1 } };
  await act(async () => otherPage.setCall(call));
  expect(newPage.call).toBe(call);
  await goAway();
  expect(newPage.work).toBeNull();
  expect(newPage.call).toBe(call);
  expect(env.recovered).toBe(0);
  await act(async () => env.state("active"));
  await vi.waitFor(() => expect(env.recovered).toBe(1));
  expect(otherPage.foreground).toBe(true);
  expect(otherPage.call).toBe(call);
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
/** Longer than the time in which the page stays. */
const goAway = async () => {
  await goTo("background");
  await act(async () => vi.advanceTimersByTimeAsync(AWAY_LIMIT_MS));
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

// Found on the phone (25 December 2026): the first call after installing was lost while Android asked for the microphone
describe("a permission question of the phone lies over the app", () => {
  const askPhone = () => {
    const answer = gate();
    let result = "";
    const asked = askSystem(async () => {
      await answer.closed;
      return "allowed";
    }).then((value) => void (result = value));
    return { answer, asked, result: () => result };
  };

  it("keeps the page and its requests, so that the call can start", async () => {
    await nextPoll();
    const work = newPage.work;
    const { generation } = client;
    const question = askPhone();
    await goTo("background");
    expect(newPage.foreground).toBe(true);
    question.answer.open();
    await act(async () => question.asked);
    expect(question.result()).toBe("allowed");
    await goTo("active");
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(client.generation).toBe(generation);
    expect(newPage.foreground).toBe(true);
    expect(work).not.toBeNull();
    expect(newPage.work?.company.id).toBe(work?.company.id);
  });

  it("clears everything when the person went to another app during the question", async () => {
    await nextPoll();
    const { generation } = client;
    const question = askPhone();
    await goTo("background");
    question.answer.open();
    await act(async () => question.asked);
    await act(async () => vi.advanceTimersByTimeAsync(AWAY_LIMIT_MS));
    expect(newPage.foreground).toBe(false);
    expect(newPage.work).toBeNull();
    expect(client.generation).toBeGreaterThan(generation);
  });

  it("checks the access again when the question stood there for longer than an absence may last", async () => {
    await nextPoll();
    const { generation } = client;
    const question = askPhone();
    await goTo("background");
    vi.setSystemTime(Date.now() + AWAY_LIMIT_MS + 1000);
    await goTo("active");
    expect(client.generation).toBeGreaterThan(generation);
    expect(newPage.foreground).toBe(true);
    question.answer.open();
    await act(async () => question.asked);
  });

});

// Owner, 26 December 2026: "it should not show offline and online again, and not fetch when the data did not change"
describe("the person leaves the app", () => {
  it("still has everything after a short absence, and checks the access behind it", async () => {
    await nextPoll();
    const { work } = newPage;
    const { generation } = client;
    await goTo("background");
    expect(newPage.work).toBe(work);
    expect(newPage.foreground).toBe(true);
    // Nothing rings, plays or counts as read meanwhile
    expect(newPage.onScreen).toBe(false);
    await act(async () => vi.advanceTimersByTimeAsync(AWAY_LIMIT_MS - 1000));
    const before = sessionReads();
    const check = gate();
    sessionGate = check.closed;
    await goTo("active");
    expect(newPage.work).toBe(work);
    expect(newPage.foreground).toBe(true);
    expect(newPage.onScreen).toBe(true);
    expect(newPage.saved).toBeNull();
    expect(client.generation).toBe(generation);
    title = "Changed meanwhile";
    check.open();
    await settle();
    expect(sessionReads()).toBe(before + 1);
    expect(newPage.work?.tasks[0]?.title).toBe("Changed meanwhile");
  });

  it("asks the server nothing while the person is away", async () => {
    await nextPoll();
    await goTo("background");
    const calls = vi.mocked(client.request).mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(vi.mocked(client.request).mock.calls.length).toBe(calls);
  });

  it("clears everything after five minutes", async () => {
    await nextPoll();
    const { generation } = client;
    await goAway();
    expect(newPage.foreground).toBe(false);
    expect(newPage.work).toBeNull();
    expect(client.generation).toBeGreaterThan(generation);
  });

  it("clears everything on the return when the phone had stopped the clock", async () => {
    await nextPoll();
    await goTo("background");
    vi.setSystemTime(Date.now() + AWAY_LIMIT_MS);
    const check = gate();
    sessionGate = check.closed;
    await goTo("active");
    expect(newPage.work).toBeNull();
    expect(newPage.foreground).toBe(false);
    check.open();
    await settle();
    expect(newPage.foreground).toBe(true);
  });

  it("loses the data at once when the access has ended meanwhile", async () => {
    await nextPoll();
    await goTo("background");
    const refused = Promise.reject(new NativeApiError(401, "unauthorized", "Signed out."));
    refused.catch(() => {});
    sessionGate = refused;
    await goTo("active");
    expect(newPage.session).toBeNull();
    expect(newPage.work).toBeNull();
    expect(newPage.foreground).toBe(false);
  });

  it("keeps the page when the server does not answer after the return", async () => {
    await nextPoll();
    const { work } = newPage;
    await goTo("background");
    const noAnswer = Promise.reject(new NativeApiError(0, "network", "No answer."));
    noAnswer.catch(() => {});
    sessionGate = noAnswer;
    await goTo("active");
    expect(newPage.work?.company.id).toBe(work?.company.id);
    expect(newPage.foreground).toBe(true);
  });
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

  await goAway();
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
  const attach = vi.spyOn(offlineStore, "attach");
  await startWithoutInternet();
  // The messages that wait are readable again too (finding 46)
  await vi.waitFor(() => expect(attach).toHaveBeenCalled());
  expect(attach.mock.calls[0][0]).toMatchObject({ serverOrigin: client.endpoint, companyId: "c", userId: "u" });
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

// Found on the emulator: the chat of a link was lost, because every page goes to Sign in without a session
it("still looks for the person while the saved data opens slower than the server fails", async () => {
  serverAllows("device");
  await nextPoll();
  const slowPhone = gate();
  reads = slowPhone.closed;
  await startWithoutInternet();
  expect(newPage.session).toBeNull();
  expect(newPage.restoring).toBe(true);
  slowPhone.open();
  await settle();
  expect(newPage.restoring).toBe(false);
  expect(newPage.session?.user.id).toBe("u");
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
  const attach = vi.spyOn(offlineStore, "attach");
  await startWithoutInternet();
  expect(attach).not.toHaveBeenCalled();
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
  await goAway();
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
  role = "viewer";
  title = "What I may see now";
  await nextPoll();
  expect(newPage.accessChange).toBe(1);
  expect(newPage.work?.tasks[0]?.title).toBe("What I may see now");
  // Nothing of the old rights stays on the phone.
  expect([...files.values()].join()).not.toContain("First title");
  await nextPoll();
  expect(newPage.accessChange).toBe(1);
});

// Found on the phone (25 December 2026): one new person in the company sent everybody to Home
describe("the server says that somebody of the company changed", () => {
  const worker = { id: "w", role: "member", managerId: "u", title: "Welder" };
  const next = async () => {
    basis += "+";
    title = "Read again";
    await nextPoll();
  };
  beforeEach(async () => {
    people = [worker];
    basis = "with the worker";
    await nextPoll();
  });

  it.each([
    ["a new person", () => [worker, { ...worker, id: "new" }]],
    ["another job title", () => [{ ...worker, title: "Fitter" }]],
    ["a person whom this one does not see", () => [worker]],
  ])("stays on the page for %s, and reads the data again", async (_name, change) => {
    const { accessChange, policyEpoch, work } = newPage;
    const { generation } = client;
    people = change();
    await next();
    expect(newPage.accessChange).toBe(accessChange);
    expect(newPage.policyEpoch).toBe(policyEpoch);
    expect(newPage.work?.readBasis).toBe(work?.readBasis);
    expect(newPage.work?.serverBasis).toBe(basis);
    expect(client.generation).toBe(generation);
    expect(newPage.work?.tasks[0]?.title).toBe("Read again");
    expect(newPage.work?.people).toHaveLength(people.length);
  });

  it.each([
    ["the worker has another manager", () => (people = [{ ...worker, managerId: "x" }])],
    ["the worker is gone", () => (people = [])],
    ["the own role is another one", () => (role = "viewer")],
  ])("goes to Home and says so when %s", async (_name, change) => {
    const { accessChange, policyEpoch } = newPage;
    change();
    await next();
    expect(newPage.accessChange).toBe(accessChange + 1);
    expect(newPage.policyEpoch).toBeGreaterThan(policyEpoch);
    expect(newPage.work?.readBasis).toBe(basis);
  });

  // Found on the emulator: the founder stopped the access of one person and landed on Home instead of on the result
  describe("and the number of the company goes up", () => {
    const start = async (own: string) => {
      role = own;
      await next();
      return { accessChange: newPage.accessChange, readBasis: newPage.work?.readBasis };
    };

    it.each([
      ["stopped the access of a person", () => (people = [])],
      ["gave a person another role", () => (people = [{ ...worker, role: "manager" }])],
      ["added a person", () => (people = [worker, { ...worker, id: "new" }])],
    ])("keeps the page of a founder who %s", async (_name, change) => {
      const before = await start("founder");
      change();
      epoch += 1;
      await next();
      expect(newPage.accessChange).toBe(before.accessChange);
      expect(newPage.work?.readBasis).toBe(before.readBasis);
      expect(newPage.work?.serverBasis).toBe(basis);
      expect(newPage.work?.people).toHaveLength(people.length);
    });

    it.each([
      ["no person changed: a private plan or article can be closed now", "founder", 1, () => {}],
      ["there was one more change than the list shows", "founder", 2, () => (people = [])],
      ["this one does not see the whole company", "member", 1, () => (people = [worker, { ...worker, id: "new" }])],
    ])("goes to Home when %s", async (_name, own, steps, change) => {
      const before = await start(own);
      change();
      epoch += steps;
      await next();
      expect(newPage.accessChange).toBe(before.accessChange + 1);
      expect(newPage.work?.readBasis).toBe(basis);
    });
  });

  it("stays when a person leaves the list and the server says that no right changed", async () => {
    people = [worker, { ...worker, id: "new" }];
    await next();
    const { accessChange } = newPage;
    people = [worker];
    await nextPoll();
    expect(newPage.accessChange).toBe(accessChange);
  });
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
  expect(otherPage.error).toBe("Could not save.");
  expect(newPage.actionError).toBe("Could not save.");
  // The card has shown it. The old pages keep theirs until the person closes it.
  await act(async () => newPage.clearActionError());
  expect(newPage.actionError).toBe("");
  expect(otherPage.error).toBe("Could not save.");
  await act(async () => otherPage.setError(""));

  await act(async () => newPage.switchCompany("not-mine"));
  expect(newPage.actionError).toBe("Company unavailable.");
  // An old page closes its own error only if it is still that one.
  await act(async () => otherPage.setError((current) => (current === "Company unavailable." ? "" : current)));
  expect(newPage.actionError).toBe("");
  expect(otherPage.error).toBe("");

  const answers = vi.mocked(client.request).getMockImplementation()!;
  vi.mocked(client.request).mockRejectedValue(new NativeApiError(0, "network", "No answer."));
  await nextPoll();
  expect(otherPage.error).toBe("No answer.");
  expect(newPage.actionError).toBe("");
  await goTo("background");
  await goTo("active");
  expect(otherPage.error).toBe("No answer.");
  expect(newPage.actionError).toBe("");

  vi.mocked(client.request).mockImplementation(answers);
  await nextPoll();
  await nextPoll();
  expect(otherPage.error).toBe("");
  expect(newPage.actionError).toBe("");
});

/** The app starts and the server refuses one address with this status. */
async function startWithRefused(end: string, status: number) {
  await act(async () => root.unmount());
  const answers = vi.mocked(client.request).getMockImplementation()!;
  vi.mocked(client.request).mockImplementation(async (path: string, ...more) => {
    if (path.split("?")[0].endsWith(end)) throw new NativeApiError(status, "refused", "Refused.");
    return answers(path, ...more) as any;
  });
  await mount();
  await settle();
  return () => vi.mocked(client.request).mockImplementation(answers);
}

it.each([
  ["/tasks", 500, "failed"],
  ["/bootstrap", 500, "failed"],
  ["/tasks", 403, "denied"],
  ["/tasks", 404, "denied"],
  ["/tasks", 0, null], // no answer: the connection strip tells it
  ["/tasks", 503, null],
])("tells why the first reading of %s with %i did not open the company", async (end, status, failure) => {
  const answerAgain = await startWithRefused(end, status);
  expect(newPage.session?.user.id).toBe("u");
  expect(newPage.foreground).toBe(false);
  expect(newPage.accessFailure).toBe(failure);

  // Try again, still refused
  await act(async () => newPage.retryCompanyAccess().catch(() => {}));
  expect(newPage.accessFailure).toBe(failure);

  answerAgain();
  await act(async () => newPage.retryCompanyAccess());
  expect(newPage.accessFailure).toBeNull();
  expect(newPage.foreground).toBe(true);
  expect(newPage.work?.tasks[0]?.title).toBe("First title");
});

it("does not hide the open data when a later reading fails", async () => {
  const answers = vi.mocked(client.request).getMockImplementation()!;
  vi.mocked(client.request).mockRejectedValue(new NativeApiError(500, "internal", "Server error."));
  await nextPoll();
  expect(newPage.foreground).toBe(true);
  expect(newPage.accessFailure).toBeNull();
  vi.mocked(client.request).mockImplementation(answers);
});

it("says that the access is gone when the client finds it out", async () => {
  await act(async () => client.onPolicyChange?.(403));
  expect(newPage.foreground).toBe(false);
  expect(newPage.accessFailure).toBe("denied");
  await nextPoll();
  expect(newPage.accessFailure).toBeNull();
  expect(newPage.foreground).toBe(true);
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
