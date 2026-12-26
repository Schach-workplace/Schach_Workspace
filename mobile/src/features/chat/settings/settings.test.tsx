// @vitest-environment happy-dom
// C-CHAT-29 and C-CHAT-30: the settings of a chat, invitations, bans, people from outside, automations and export.
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NavSnapshot } from "../../../../../shared/communication/spaces";
import type { Conversation } from "../../shell/workspaceTypes";
import { AutomationFormScreen } from "./AutomationFormScreen";
import { ChatAccessScreen } from "./ChatAccessScreen";
import { adminPages } from "./ChatAdminRows";
import { ChatAutomationsScreen } from "./ChatAutomationsScreen";
import { ChatExportScreen } from "./ChatExportScreen";
import { ChatGuestsScreen } from "./ChatGuestsScreen";
import { ChatSettingsScreen } from "./ChatSettingsScreen";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  request: vi.fn(),
  say: vi.fn(),
  share: vi.fn(async () => {}),
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn(), canGoBack: () => true, dismissTo: vi.fn() },
  clock: 1_000_000,
  keys: 0,
  nav: null as NavSnapshot | null, // null: no spaces
}));
vi.mock("../../../client", () => ({
  client: { request: env.request, requestThread: env.request, endpoint: "https://test.invalid" },
}));
vi.mock("../../../navStore", async () => {
  const { EMPTY_NAV } = await import("../../../../../shared/communication/spaces");
  return { useConnectNav: () => ({ nav: env.nav ?? EMPTY_NAV, reload: async () => {}, toggleFavorite: vi.fn() }) };
});
vi.mock("../../../shareDocument", () => ({ shareDocument: env.share }));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
vi.mock("expo-clipboard", () => ({ setStringAsync: async () => true }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ children, strip, floating }: Record<string, ReactNode>) => (
    <main>
      {children}
      {floating}
      <footer>{strip}</footer>
    </main>
  ),
}));
vi.mock("expo-router", () => ({
  router: env.router,
  usePreventRemove: () => () => {},
  useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/icons", () => {
  const Icon = () => createElement("i");
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, actions }: { open: boolean; title: string; children?: ReactNode; actions?: ReactNode }) =>
    open ? (
      <section role="dialog" aria-label={title}>
        {children}
        {actions}
      </section>
    ) : null,
}));
vi.mock("../../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: 1, large: false }),
  useReduceMotion: () => true,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

const ROOT = "/companies/c/conversations/r1";
const group = (more: object = {}) =>
  ({
    id: "r1",
    title: "Site team",
    kind: "group",
    public: false,
    archived: false,
    version: 3,
    forwarding: "deny",
    permissions: { manage: true, editDetails: true, setPostingPolicy: false, invite: true, joined: true, post: true },
    ...more,
  }) as unknown as Conversation;
const nothing = { manage: false, editDetails: false, setPostingPolicy: false, joined: true, post: true };
const refusal = (status: number, code: string) => Object.assign(new Error("Server words"), { status, code });

let server: Record<string, unknown>;
function serve(chat: Conversation, role = "owner", more: Record<string, unknown> = {}) {
  server = {
    [ROOT]: {
      conversation: chat,
      permissions: chat.permissions,
      members: [{ userId: "me", role, epoch: 1, active: true }],
    },
    [`${ROOT}/invitations`]: { invitations: [] },
    [`${ROOT}/bans`]: { bans: [] },
    ...more,
  };
}
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // Every look at the clock is one second later, so that no tap counts as a double tap
  let clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  vi.clearAllMocks();
  env.keys = 0;
  env.nav = null;
  env.request.mockReset().mockImplementation(async (path: string, method = "GET") => {
    if (method !== "GET") return {};
    if (path in server) return server[path];
    if (path.startsWith(`${ROOT}/sync`)) return { events: [], cursor: "e1", hasMore: false };
    throw refusal(404, "not_found");
  });
  vi.spyOn(Date, "now").mockImplementation(() => (env.clock += 1000)); // two taps are never one double tap
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id: "me" } },
    refresh: vi.fn(async () => {}),
    work: {
      me: { id: "me", role: "member" },
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [
        { id: "me", name: "Asha Verma", active: true },
        { id: "u2", name: "Vikram Desai", title: "Head", active: true },
      ],
    },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.mocked(Date.now).mockRestore();
  host.remove();
  vi.restoreAllMocks();
});

const show = (page: ReactNode) => act(async () => root.render(page));
/** The last one: the button in an open sheet, not the one below it. */
const find = (label: string) => {
  const all = [...host.querySelectorAll<HTMLElement>("[aria-label]")];
  return (
    all.findLast((one) => one.getAttribute("aria-label") === label) ??
    all.find((one) => one.getAttribute("aria-label")!.startsWith(`${label},`))
  );
};
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const type = (label: string, value: string) =>
  act(async () => {
    const field = find(label) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const note = () => host.querySelector("footer")!.textContent;
const sent = (method: string) => env.request.mock.calls.filter((call) => call[1] === method);

describe("the settings of a chat", () => {
  it("sends only what changed", async () => {
    serve(group());
    await show(<ChatSettingsScreen id="r1" />);
    expect(note()).toContain("Nothing changed yet");
    await type("Name", "Site team 2");
    await press("Messages may be forwarded");
    await press("Save chat settings");
    expect(sent("PATCH")).toEqual([
      [ROOT, "PATCH", { expectedVersion: 3, title: "Site team 2", forwarding: "selected" }],
    ]);
    expect(env.router.back).toHaveBeenCalledOnce();
  });

  it("shows the new state when somebody else was faster, and asks again", async () => {
    serve(group());
    await show(<ChatSettingsScreen id="r1" />);
    await type("Name", "Mine");
    serve(group({ title: "Theirs", version: 4 }));
    env.request.mockRejectedValueOnce(refusal(409, "version_conflict"));
    await press("Save chat settings");
    expect((find("Name") as HTMLInputElement).value).toBe("Theirs");
    expect(host.textContent).toContain("Someone changed this chat at the same time");
    expect(env.router.back).not.toHaveBeenCalled();
    await type("Name", "Mine");
    await press("Save chat settings");
    expect(sent("PATCH").at(-1)![2]).toEqual({ expectedVersion: 4, title: "Mine" });
  });

  it("shows forwarding only to the owner, and nothing to a person without the right", async () => {
    serve(group(), "moderator");
    await show(<ChatSettingsScreen id="r1" />);
    expect(find("Name")).toBeTruthy();
    expect(find("Messages may be forwarded")).toBeUndefined();
    serve(group({ permissions: nothing }), "member");
    await show(<ChatSettingsScreen key="member" id="r1" />);
    expect(host.textContent).toContain("You cannot change this");
    expect(find("Name")).toBeUndefined();
  });

  it("asks before it archives", async () => {
    serve(group());
    await show(<ChatSettingsScreen id="r1" />);
    await press("Archive chat");
    expect(sent("PATCH")).toHaveLength(0);
    serve(group({ archived: true, version: 4 }));
    await press("Archive chat");
    expect(sent("PATCH")[0][2]).toEqual({ expectedVersion: 3, archived: true });
    expect(host.textContent).toContain("This chat is archived");
    expect(find("Open again")).toBeTruthy();
  });

  it("moves a channel to another space and category, only for a manager of the space", async () => {
    const spaces = (canManage: boolean): NavSnapshot => ({
      spaces: [
        { id: "s1", name: "Podium", kind: "project", position: 1, version: 1, canManage, canCreateChannel: canManage },
        { id: "s2", name: "Tower", kind: "project", position: 2, version: 1, canManage, canCreateChannel: canManage },
      ],
      categories: [
        { id: "k1", spaceId: "s1", name: "Drawings", position: 1, version: 1 },
        { id: "k3", spaceId: "s2", name: "Site", position: 1, version: 1 },
      ],
      favorites: [],
      collapsed: [],
      canCreateSpace: false,
    });
    serve(group({ kind: "channel", public: true, spaceId: "s1", categoryId: "k1" }));
    env.nav = spaces(false);
    await show(<ChatSettingsScreen id="r1" />);
    expect(find("Name")).toBeTruthy();
    expect(find("Space")).toBeUndefined();
    env.nav = spaces(true);
    await show(<ChatSettingsScreen key="manager" id="r1" />);
    await press("Space");
    await press("Tower");
    await press("Category");
    await press("Site");
    await press("Save chat settings");
    expect(sent("PATCH")).toEqual([[ROOT, "PATCH", { expectedVersion: 3, spaceId: "s2", categoryId: "k3" }]]);
  });
});

describe("the rows of the admin pages", () => {
  const rows = (chat: Conversation, role: string, companyRole = "member") =>
    adminPages(chat, { role, companyRole, placeable: false });

  it("are only for people with the right", () => {
    expect(rows(group(), "owner")).toEqual(["settings", "access", "automations"]);
    expect(rows(group({ forwarding: "selected" }), "owner")).toContain("export");
    expect(rows(group({ forwarding: "selected" }), "moderator")).not.toContain("export");
    expect(rows(group({ permissions: nothing }), "member")).toEqual([]);
    const channel = group({ kind: "channel", public: true, permissions: nothing });
    expect(rows(channel, "member")).toEqual([]);
    expect(rows(channel, "member", "admin")).toEqual(["automations", "guests"]);
    expect(rows(group({ kind: "channel", externalShared: true, permissions: nothing }), "member")).toEqual(["guests"]);
  });
});

describe("who can join", () => {
  it("asks once more, then shows the link once", async () => {
    serve(group());
    await show(<ChatAccessScreen id="r1" />);
    expect(host.textContent).toContain("No open invitations.");
    await press("Person");
    await press("Vikram Desai");
    await press("1 day");
    await press("Make invitation");
    expect(host.textContent).toContain("Vikram Desai will see all messages of Site team");
    expect(sent("POST")).toHaveLength(0);
    env.request.mockResolvedValueOnce({ token: "cri_abc" });
    await press("Make invitation");
    expect(sent("POST")[0]).toEqual([`${ROOT}/invitations`, "POST", { userId: "u2", expiresInHours: 24 }]);
    expect(host.textContent).toContain("roomInvite=cri_abc");
  });

  it("bans only with a reason, and lifts a ban", async () => {
    serve(group({ kind: "channel", public: true, permissions: { ...nothing, ban: true } }), "moderator");
    await show(<ChatAccessScreen id="r1" />);
    expect(host.textContent).toContain("Nobody is banned.");
    await press("Ban a person");
    await press("Vikram Desai");
    await press("Ban");
    expect(sent("POST")).toHaveLength(0);
    await type("Why?", "Shared private prices");
    await press("Ban");
    expect(sent("POST")[0]).toEqual([`${ROOT}/bans`, "POST", { userId: "u2", reason: "Shared private prices" }]);
  });

  it("takes an open invitation back, and lists no old one", async () => {
    const open = { id: "i1", inviteeId: "u2", status: "pending", createdAt: "2026-12-20T06:00:00Z", expiresAt: "2099-01-01T00:00:00Z" };
    const old = { ...open, id: "i2", inviteeId: "u3", inviteeName: "Old Guest", expiresAt: "2020-01-01T00:00:00Z" };
    serve(group(), "owner", { [`${ROOT}/invitations`]: { invitations: [open, old] } });
    await show(<ChatAccessScreen id="r1" />);
    expect(host.textContent).not.toContain("Old Guest");
    await press("Take back the invitation for Vikram Desai");
    expect(sent("DELETE")).toHaveLength(0);
    await press("Take back");
    expect(sent("DELETE")).toEqual([[`${ROOT}/invitations/i1`, "DELETE"]]);
    expect(env.say).toHaveBeenLastCalledWith({ kind: "done", title: "Invitation taken back" });
  });

  it("lifts a ban after a question", async () => {
    const ban = { userId: "u2", reason: "Shared private prices", createdAt: "2026-12-20T06:00:00Z" };
    const channel = group({ kind: "channel", public: true, permissions: { ...nothing, ban: true } });
    serve(channel, "moderator", { [`${ROOT}/bans`]: { bans: [ban] } });
    await show(<ChatAccessScreen id="r1" />);
    expect(host.textContent).toContain("Shared private prices");
    await press("Lift the ban for Vikram Desai");
    expect(sent("DELETE")).toHaveLength(0);
    await press("Lift the ban");
    expect(sent("DELETE")).toEqual([[`${ROOT}/bans/u2`, "DELETE"]]);
  });

  it("hides or shows old messages for new people, only in the direction that is allowed", async () => {
    const channel = (historyVisibility: string, rights: object) =>
      group({ kind: "channel", public: true, historyVisibility, permissions: { ...nothing, ...rights } });
    serve(channel("full", { setHistoryFromJoin: true, setHistoryFull: false }));
    await show(<ChatAccessScreen id="r1" />);
    await press("Only from the day they join");
    expect(host.textContent).toContain("Only an admin of your company can change this back.");
    expect(sent("PATCH")).toHaveLength(0);
    await press("Hide old messages");
    expect(sent("PATCH")).toEqual([[ROOT, "PATCH", { expectedVersion: 3, historyVisibility: "from_join" }]]);

    // Hidden already, and this person may not show them again
    serve(channel("from_join", { setHistoryFromJoin: true, setHistoryFull: false }));
    await show(<ChatAccessScreen key="owner" id="r1" />);
    expect(host.textContent).toContain("You cannot change this");

    serve(channel("from_join", { setHistoryFromJoin: true, setHistoryFull: true }));
    await show(<ChatAccessScreen key="admin" id="r1" />);
    await press("All messages");
    expect(host.textContent).toContain("Everybody in this channel will see all messages");
    await press("Show all messages");
    expect(sent("PATCH").at(-1)![2]).toEqual({ expectedVersion: 3, historyVisibility: "full" });
  });

  it("is closed without the right", async () => {
    serve(group({ permissions: nothing }), "member");
    await show(<ChatAccessScreen id="r1" />);
    expect(host.textContent).toContain("You cannot change this");
    expect(find("Make invitation")).toBeUndefined();
  });
});

describe("people from outside", () => {
  const path = `${ROOT}/external-guests`;
  const channel = group({ kind: "channel", public: false, historyVisibility: "full" });
  const guest = { id: "x1", name: "Ravi", organization: "Vendor Ltd", state: "active", expiresAt: "2027-01-20T00:00:00Z" };

  it("says who will see what before it invites", async () => {
    serve(channel, "owner", { [path]: { guests: [guest], canManage: true, canInvite: true, maxDays: 90, defaultDays: 30 } });
    await show(<ChatGuestsScreen id="r1" />);
    await press("Make invitation");
    expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Name is missing" }));
    await type("Name", "Meera");
    await type("Company", "Glass Works");
    await press("Make invitation");
    expect(host.textContent).toContain("Meera from Glass Works will see every new message");
    env.request.mockResolvedValueOnce({
      guest: { ...guest, id: "x2", name: "Meera", state: "invited" },
      url: "https://test.invalid/#/external?invite=xgi_1",
    });
    await press("Make invitation");
    expect(sent("POST")[0][2]).toEqual({
      name: "Meera",
      organization: "Glass Works",
      expiresInDays: 30,
      history: "from_acceptance",
    });
    expect(host.textContent).toContain("invite=xgi_1");
  });

  it("shows old messages only after a choice, and never in a channel that hides them", async () => {
    const people = { [path]: { guests: [], canManage: true, canInvite: true, maxDays: 90, defaultDays: 30 } };
    serve(channel, "owner", people);
    await show(<ChatGuestsScreen id="r1" />);
    await type("Name", "Meera");
    await type("Company", "Glass Works");
    await press("All");
    await press("Make invitation");
    expect(host.textContent).toContain("will see all messages and files of Site team, also the old ones");
    env.request.mockResolvedValueOnce({
      guest: { ...guest, id: "x2", name: "Meera", state: "invited" },
      url: "https://test.invalid/#/external?invite=xgi_1",
    });
    await press("Make invitation");
    expect(sent("POST")[0][2]).toMatchObject({ history: "full" });
    // The next person starts with the safe choice again
    expect(find("From now on")?.getAttribute("aria-checked")).toBe("true");

    serve(group({ kind: "channel", public: false, historyVisibility: "from_join" }), "owner", people);
    await show(<ChatGuestsScreen key="hidden" id="r1" />);
    expect(find("Make invitation")).toBeTruthy();
    expect(find("Old messages")).toBeUndefined();
  });

  it("ends an access only after a question", async () => {
    serve(channel, "owner", { [path]: { guests: [guest], canManage: true, canInvite: true, maxDays: 90, defaultDays: 30 } });
    await show(<ChatGuestsScreen id="r1" />);
    await press("End the access of Ravi");
    expect(sent("POST")).toHaveLength(0);
    await press("End access");
    expect(sent("POST")).toEqual([[`${path}/x1/revoke`, "POST", {}]]);
    expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "done", title: "Access ended" }));
  });

  it("shows a member only the names, and says when it is off", async () => {
    serve(channel, "member", { [path]: { guests: [guest], canManage: false, canInvite: false } });
    await show(<ChatGuestsScreen id="r1" />);
    expect(host.textContent).toContain("Ravi");
    expect(find("End the access of Ravi")).toBeUndefined();
    expect(find("Make invitation")).toBeUndefined();
    serve(channel);
    await show(<ChatGuestsScreen key="off" id="r1" />);
    expect(host.textContent).toContain("Not switched on");
  });
});

describe("automations", () => {
  const features = "/companies/c/connect/v2/features";
  const path = `${ROOT}/automation`;
  const flow = {
    id: "w1",
    name: "Welcome",
    trigger: "message.posted",
    status: "active",
    currentVersion: 2,
    actionTypes: ["message.post"],
    definition: {
      version: 2,
      name: "Welcome",
      trigger: "message.posted",
      triggerConfig: {},
      actions: [{ type: "message.post", body: "Hello" }],
      serviceAccountId: "a1",
    },
  };
  const automation = (more: object = {}) => ({
    [features]: { features: { workflowAutomation: true } },
    [path]: {
      workflows: [flow],
      canManage: true,
      canSeeRuns: true,
      serviceAccounts: [{ id: "a1", name: "Helper", actions: ["message.post", "task.create"] }],
      endpoints: [],
      ...more,
    },
  });

  it("needs a name, a trigger and an action, and says who sees it", async () => {
    serve(group(), "owner", automation());
    await show(<AutomationFormScreen id="r1" />);
    expect(note()).toContain("Name is missing");
    expect(find("When this happens")?.getAttribute("aria-label")).toContain("Somebody writes a message");
    await type("Name", "Reminder");
    expect(note()).toContain("Message is missing");
    await press("Save automation");
    expect(sent("POST")).toHaveLength(0);
    await type("Message", "Please add photos");
    expect(note()).toContain("Ready to save");
    await press("Save automation");
    expect(host.textContent).toContain("Everybody in Site team sees the messages it writes.");
    await press("Start automation");
    expect(sent("POST")[0]).toEqual([
      `${path}/workflows`,
      "POST",
      {
        name: "Reminder",
        serviceAccountId: "a1",
        trigger: "message.posted",
        triggerConfig: {},
        actions: [{ type: "message.post", body: "Please add photos" }],
      },
    ]);
  });

  it("changes one with its version, and pauses it", async () => {
    serve(group(), "owner", automation());
    await show(<AutomationFormScreen id="r1" workflow="w1" />);
    await type("Message", "Hello all");
    await press("Save automation");
    expect(host.querySelector('[aria-label="Save this automation?"]')).toBeTruthy();
    expect(sent("POST")).toHaveLength(0);
    // The question stands before the strip of the page, and its button has the same name
    await act(async () => host.querySelector<HTMLElement>('[aria-label="Save automation"]')!.click());
    expect(sent("POST")[0]).toEqual([`${path}/workflows/w1/versions`, "POST", expect.objectContaining({ expectedVersion: 2 })]);
    await show(<ChatAutomationsScreen id="r1" />);
    await press("Welcome");
    await press("Pause");
    expect(sent("PATCH")[0]).toEqual([`${path}/workflows/w1`, "PATCH", { status: "paused" }]);
  });

  it("is hidden without the right, and says when the company does not use it", async () => {
    serve(group(), "member", automation({ canManage: false, canSeeRuns: false, serviceAccounts: [] }));
    await show(<ChatAutomationsScreen id="r1" />);
    expect(find("New automation")).toBeUndefined();
    await press("Welcome");
    expect(find("Pause")).toBeUndefined();
    await show(<AutomationFormScreen id="r1" />);
    expect(host.textContent).toContain("You cannot change this");
    serve(group(), "owner", { [features]: { features: {} } });
    env.request.mockClear();
    await show(<ChatAutomationsScreen key="off" id="r1" />);
    expect(host.textContent).toContain("Automations are off");
    expect(env.request.mock.calls.map(([asked]) => asked)).not.toContain(path);
  });

  it("leaves out a kind that this app does not know", async () => {
    serve(group(), "owner", automation({ workflows: [flow, { ...flow, id: "w2", name: "From a newer app", trigger: "moon.full" }] }));
    await show(<ChatAutomationsScreen id="r1" />);
    expect(find("Welcome")).toBeTruthy();
    expect(host.textContent).not.toContain("From a newer app");
  });

  it("says why it stopped by itself, shows its last runs and starts it again", async () => {
    const run = {
      id: "run1", version: 2, trigger: "message.posted", status: "failed", attempts: 1, error: "authority_lost",
      createdAt: "2026-12-20T06:00:00Z", steps: [],
    };
    serve(group(), "owner", {
      ...automation({ workflows: [{ ...flow, status: "paused", pausedReason: "circuit_open" }] }),
      [`${path}/workflows/w1/runs`]: { runs: [run] },
    });
    await show(<ChatAutomationsScreen id="r1" />);
    await press("Welcome");
    expect(host.textContent).toContain("It was paused by itself because it ran too often.");
    await press("Show last runs");
    expect(host.textContent).toContain("Its account or the person who made it lost the right for this.");
    await press("Start again");
    expect(host.textContent).toContain("Everybody in Site team sees the messages it writes.");
    expect(sent("PATCH")).toHaveLength(0);
    await press("Start again");
    expect(sent("PATCH")).toEqual([[`${path}/workflows/w1`, "PATCH", { status: "active" }]]);
  });

  it("never shows the automations of one chat in another", async () => {
    const other = "/companies/c/conversations/r2";
    const second = group({ id: "r2", title: "Finance" });
    serve(group(), "owner", {
      ...automation(),
      [other]: { conversation: second, permissions: second.permissions, members: [{ userId: "me", role: "owner", active: true }] },
      [`${other}/automation`]: { workflows: [{ ...flow, name: "Daily plan" }], canManage: true, canSeeRuns: true, serviceAccounts: [], endpoints: [] },
    });
    let late: () => void = () => {};
    env.request.mockImplementation(async (asked: string) => {
      if (asked === path) return new Promise((resolve) => (late = () => resolve(server[path])));
      return server[asked];
    });
    await show(<ChatAutomationsScreen id="r1" />);
    await show(<ChatAutomationsScreen id="r2" />);
    expect(host.textContent).toContain("Daily plan");
    await act(async () => late());
    expect(host.textContent).toContain("Daily plan");
    expect(host.textContent).not.toContain("Welcome");
  });
});

describe("export", () => {
  const message = (sequence: number, body: string) => ({
    id: `m${sequence}`,
    conversationId: "r1",
    sequence,
    revision: 1,
    removed: false,
    senderId: "u2",
    body,
    createdAt: "2026-12-20T06:00:00Z",
  });
  const history = {
    [`${ROOT}/messages`]: { messages: [message(1, "First"), message(2, "Second")], hasMore: false, eventsCursor: "e1", cursor: "" },
  };

  it("needs a message, a purpose and the tick, asks, then shares the file", async () => {
    serve(group({ forwarding: "selected" }), "owner", history);
    await show(<ChatExportScreen id="r1" />);
    expect(note()).toContain("No message chosen");
    await press("Second");
    expect(note()).toContain("Purpose is missing");
    await type("Why do you need this copy?", "For the client");
    expect(note()).toContain("One tick is missing");
    await press("Export messages");
    expect(sent("POST")).toHaveLength(0);
    await press("This copy leaves the app and is not protected any more");
    await press("Export messages");
    expect(host.textContent).toContain("Everybody who gets the file can read these messages.");
    await press("Export");
    expect(sent("POST")[0]).toEqual([
      `${ROOT}/exports`,
      "POST",
      {
        expectedPolicyVersion: 3,
        messageIds: ["m2"],
        messageRevisions: { m2: 1 },
        purpose: "For the client",
        acknowledgedIndependentCopy: true,
        retryKey: "key-1",
      },
    ]);
    await vi.waitFor(() => expect(env.share).toHaveBeenCalledOnce());
  });

  /** Message and purpose are chosen, the tick is set. */
  async function ready() {
    serve(group({ forwarding: "selected" }), "owner", history);
    await show(<ChatExportScreen id="r1" />);
    await press("Second");
    await type("Why do you need this copy?", "For the client");
    await press("This copy leaves the app and is not protected any more");
  }
  const keys = () => sent("POST").map(([, , body]) => body.retryKey);

  it("keeps its key after a failure of the share window, and takes a new one for another export", async () => {
    await ready();
    const tryOnce = async (times: number) => {
      env.share.mockRejectedValueOnce(new Error("No app can take it"));
      await press("Export messages");
      await press("Export");
      await act(async () => {
        await vi.waitFor(() => expect(env.share).toHaveBeenCalledTimes(times));
      });
      await vi.waitFor(() => expect(find("Export messages")).toBeTruthy()); // not busy any more
      expect(env.router.back).not.toHaveBeenCalled();
    };
    await tryOnce(1);
    await tryOnce(2);
    expect(keys()).toEqual(["key-1", "key-1"]);
    await type("Why do you need this copy?", "For the bank");
    await tryOnce(3);
    expect(keys()).toEqual(["key-1", "key-1", "key-2"]);
  });

  it("keeps its key also after the page was closed and opened again", async () => {
    await ready();
    env.share.mockRejectedValueOnce(new Error("No app can take it"));
    await press("Export messages");
    await press("Export");
    await act(async () => {
      await vi.waitFor(() => expect(env.share).toHaveBeenCalledOnce());
    });
    await show(<p>Another page</p>);
    await ready();
    await press("Export messages");
    await press("Export");
    await act(async () => {
      await vi.waitFor(() => expect(env.share).toHaveBeenCalledTimes(2));
    });
    expect(keys()).toEqual(["key-1", "key-1"]);
    await vi.waitFor(() => expect(env.router.back).toHaveBeenCalledOnce());
  });

  // Android: the share page is another app, and the access is read again meanwhile. That can close this page
  it("says that the copy is made, also when the page closed behind the share page", async () => {
    await ready();
    let back = () => {};
    env.share.mockImplementationOnce(() => new Promise<void>((resolve) => (back = resolve)));
    await press("Export messages");
    await press("Export");
    await vi.waitFor(() => expect(env.share).toHaveBeenCalledOnce());
    await show(<p>Another page</p>);
    await act(async () => back());
    expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "done", title: "Copy made" }));
    expect(env.router.back).not.toHaveBeenCalled();
    // The next export is a new one
    await ready();
    await press("Export messages");
    await press("Export");
    await vi.waitFor(() => expect(env.share).toHaveBeenCalledTimes(2));
    expect(keys()).toEqual(["key-1", "key-2"]);
  });

  it("locks the page after no answer, and sends the same export once more", async () => {
    await ready();
    env.request.mockRejectedValueOnce(refusal(0, "network"));
    await press("Export messages");
    await press("Export");
    expect(note()).toContain("No answer yet");
    await press("First"); // nothing can be changed now
    await press("Try the export again");
    await press("Export");
    await act(async () => {
      await vi.waitFor(() => expect(env.share).toHaveBeenCalledOnce());
    });
    const [first, again] = sent("POST");
    expect(again).toEqual(first);
    await vi.waitFor(() => expect(env.router.back).toHaveBeenCalledOnce());
  });

  it("is closed without the right, and while forwarding is off", async () => {
    serve(group({ forwarding: "selected" }), "moderator", history);
    await show(<ChatExportScreen id="r1" />);
    expect(host.textContent).toContain("You cannot change this");
    serve(group(), "owner", history);
    await show(<ChatExportScreen key="off" id="r1" />);
    expect(host.textContent).toContain("Messages stay in this chat");
    expect(find("Export messages")).toBeUndefined();
  });
});
