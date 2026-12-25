// @vitest-environment happy-dom
// C-AI-01: the page Search.
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearRecentSearches } from "../../../../shared/communication/search";
import { openedRecently, type OpenedRecord } from "./openedRecently";
import { SearchScreen } from "./SearchScreen";
import { SEARCH_WAIT_MS } from "./useSearch";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  strip: null as object | null,
  retry: vi.fn(async () => {}),
  select: vi.fn(),
  router: { push: vi.fn(), back: vi.fn(), dismissTo: vi.fn(), canGoBack: () => true },
  client: { endpoint: "https://one.test", generation: 1, requestSearch: vi.fn(), request: vi.fn() },
}));
vi.mock("../../client", () => ({ client: env.client }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({
  useConnection: () => ({ strip: env.strip, retry: env.retry }),
  openNetworkSettings: async () => {},
}));
vi.mock("../shell/SwitchCompanySheet", () => ({ SwitchCompanySheet: () => null }));
vi.mock("../../ui/Message", () => ({ useMessage: () => () => {} }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) =>
        (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-router", () => ({
  router: env.router,
  useIsFocused: () => true,
  useNavigation: () => ({ getState: () => undefined }),
  useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
}));
vi.mock("react-native-safe-area-context", async () => {
  const { createContext } = await import("react");
  return {
    useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
    SafeAreaProvider: ({ children }: { children: ReactNode }) => children,
    SafeAreaInsetsContext: createContext(null),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const SCOPE = JSON.stringify(["https://one.test", "c_1", "u_1"]);
const work = {
  company: { id: "c_1" },
  tasks: [{ id: "t_1", title: "Check the podium panels", code: "SCH-7", status: "blocked", ownerId: "u_1", dueDate: "" }],
  projects: [{ id: "p_1", name: "Podium Tower" }],
  people: [
    { id: "u_1", name: "Asha Verma", title: "Engineer", departmentId: "d_1" },
    { id: "u_2", name: "Ravi Kulkarni", title: "Buyer", departmentId: "d_2" },
  ],
  departments: [{ id: "d_1", name: "Design" }, { id: "d_2", name: "Purchase" }],
};
const workspace = (more: Record<string, unknown> = {}) => ({
  company: "c_1", foreground: true, saved: null, policyEpoch: 1, conversations: [], select: env.select, work,
  session: { user: { id: "u_1" }, companies: [{ id: "c_1", name: "First Works" }] },
  ...more,
});

/** What the server answers, by kind. An Error is a failed request. */
let answers: Record<string, object>;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.clearAllMocks();
  clearRecentSearches();
  void openedRecently.clear();
  Object.assign(env, { w: workspace(), strip: null });
  answers = { people: { people: [] }, rooms: { rooms: [] }, messages: { results: [], rooms: [] } };
  env.client.requestSearch.mockImplementation(async (path: string) => {
    const answer = answers[new URL(path, "https://one.test").pathname.split("/").at(-1)!];
    if (answer instanceof Error) throw answer;
    return answer;
  });
  env.client.request.mockImplementation(() => new Promise(() => {}));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = () => act(async () => root.render(<SearchScreen />));
const words = () => host.textContent ?? "";
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const row = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (element: HTMLElement | null) =>
  act(async () => {
    if (!element) throw new Error(`Nothing to press in ${host.innerHTML}`);
    // The test ID can stand on the row or on the button inside it
    (element.matches('button, [role="button"], input') ? element : element.querySelector<HTMLElement>('button, [role="button"]') ?? element).click();
  });
const type = async (text: string) => {
  const field = host.querySelector<HTMLInputElement>('[aria-label="Search this company"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(SEARCH_WAIT_MS); });
};
const opened = (...records: OpenedRecord[]) => {
  for (const record of records) void openedRecently.remember(SCOPE, record);
};
const failed = (status: number) => Object.assign(new Error("Server error"), { status });

describe("results", () => {
  it("shows the groups in their order", async () => {
    answers.people = { people: [{ id: "u_2", name: "Ravi Kulkarni", title: "Buyer" }] };
    answers.rooms = { rooms: [{ id: "r_1", title: "Podium news", kind: "channel", joined: false, archived: false }] };
    answers.messages = {
      results: [{ id: "m_1", conversationId: "r_1", senderId: "u_2", body: "The podium is ready", hasFile: false }],
      rooms: [{ id: "r_1", title: "Podium news", kind: "channel" }],
    };
    await show();
    await type("podium");
    const places = ["Tasks", "People", "Projects", "Chats", "Messages"].map((title) => words().indexOf(title));
    expect(places.every((place) => place >= 0)).toBe(true);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
    expect(row("search-task-t_1")?.textContent).toContain("SCH-7");
    expect(row("search-task-t_1")?.textContent).toContain("Blocked");
    expect(row("search-person-u_2")?.textContent).toContain("Buyer, Purchase");
    expect(row("search-chat-r_1")?.textContent).toContain("Not joined");
    expect(row("search-message-m_1")?.textContent).toContain("Ravi Kulkarni: The podium is ready");
    expect(words()).toContain("5 found");
  });

  it("keeps the other groups when one fails, and shows People after the new try", async () => {
    answers.people = failed(500);
    await show();
    await type("podium");
    expect(row("search-task-t_1")).not.toBeNull();
    expect(row("search-project-p_1")).not.toBeNull();
    expect(words()).toContain("Could not search people.");
    answers.people = { people: [{ id: "u_2", name: "Ravi Kulkarni" }] };
    await press(find("Try again to search people"));
    expect(row("search-person-u_2")).not.toBeNull();
    expect(words()).not.toContain("Could not search people.");
  });

  it("says that nothing was found and what to do", async () => {
    await show();
    await type("zzz");
    expect(words()).toContain("Nothing found");
    expect(words()).toContain("Try another name or code.");
  });

  it("does not say that nothing was found while a group failed", async () => {
    answers.messages = failed(500);
    await show();
    await type("zzz");
    expect(words()).not.toContain("Nothing found");
    expect(words()).not.toContain("0 found");
    expect(words()).toContain("Could not search messages.");
  });

  it("asks for fewer words", async () => {
    await show();
    await type("a b c d e f g h i");
    expect(words()).toContain("Use fewer words.");
    expect(env.client.requestSearch).not.toHaveBeenCalled();
  });
});

describe("opening", () => {
  it("opens a task and remembers it with the words", async () => {
    await show();
    await type("podium");
    await press(row("search-task-t_1"));
    expect(env.router.push).toHaveBeenCalledWith({ pathname: "/task/[id]", params: { id: "t_1", company: "c_1" } });
    expect(openedRecently.read()).toEqual({ scope: SCOPE, records: [{ kind: "task", id: "t_1" }] });
    await type("");
    expect(words()).toContain("Opened recently");
    expect(words()).toContain("Last searches");
    expect(row("search-opened-task-t_1")).not.toBeNull();
    await press(find("Search again: podium"));
    expect(host.querySelector<HTMLInputElement>("input")?.value).toBe("podium");
  });

  it("selects the chat of a message before it opens it", async () => {
    answers.messages = {
      results: [{ id: "m_1", conversationId: "r_1", senderId: "u_2", body: "Ready", hasFile: false }], rooms: [],
    };
    await show();
    await type("ready");
    await press(row("search-message-m_1"));
    expect(env.select).toHaveBeenCalledWith("r_1");
    expect(env.router.push).toHaveBeenCalledWith({
      pathname: "/chat/[id]", params: { id: "r_1", company: "c_1", messageId: "m_1" },
    });
  });
});

describe("the empty field", () => {
  it("says what can be found until something was opened", async () => {
    await show();
    expect(words()).toContain("Search tasks, people, chats");
    expect(words()).not.toContain("Opened recently");
  });

  it("shows only records the person may still see", async () => {
    env.client.request.mockImplementation(async (path: string) => {
      if (path.includes("/conversations/r_open"))
        return { conversation: { id: "r_open", kind: "group", title: "Site team" }, members: [{}, {}, {}] };
      throw failed(404);
    });
    opened(
      { kind: "task", id: "t_1" }, { kind: "task", id: "t_gone" }, { kind: "person", id: "u_2" },
      { kind: "chat", id: "r_open" }, { kind: "chat", id: "r_gone" },
    );
    await show();
    expect(row("search-opened-task-t_1")?.textContent).toContain("Task, SCH-7");
    expect(row("search-opened-person-u_2")?.textContent).toContain("Person, Buyer");
    expect(row("search-opened-chat-r_open")?.textContent).toContain("Group chat, 3 people");
    expect(row("search-opened-task-t_gone")).toBeNull();
    expect(row("search-opened-chat-r_gone")).toBeNull();
    expect(openedRecently.read().records).not.toContainEqual({ kind: "chat", id: "r_gone" });
  });
});

describe("without internet", () => {
  it("searches the phone and says what needs internet", async () => {
    env.strip = { state: "off" };
    await show();
    await type("podium");
    expect(row("search-task-t_1")).not.toBeNull();
    expect(words()).toContain("2 found on this phone");
    expect(words()).toContain("People, chats and messages need internet.");
    expect(env.client.requestSearch).not.toHaveBeenCalled();
  });

  it("says it when the phone has nothing", async () => {
    env.strip = { state: "off" };
    await show();
    await type("zzz");
    expect(words()).toContain("Nothing found on this phone");
    expect(words()).not.toContain("0 found");
  });

  it("waits, and does not speak of missing internet, while the access is checked after a return", async () => {
    env.w = workspace({ foreground: false, saved: { tasks: { data: { rows: work.tasks } } } });
    await show();
    await type("podium");
    expect(row("search-task-t_1")).not.toBeNull();
    expect(words()).toContain("Searching…");
    expect(words()).not.toContain("internet");
  });

  it("shows no company data before the access is checked", async () => {
    env.w = workspace({ foreground: false });
    opened({ kind: "task", id: "t_1" });
    await show();
    expect(row("search-opened-task-t_1")).toBeNull();
    expect(host.innerHTML).toContain("Checking your access");
  });
});
