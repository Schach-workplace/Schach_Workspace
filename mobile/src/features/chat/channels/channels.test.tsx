// @vitest-environment happy-dom
// C-CHAT-25: spaces and channels: who sees New space and Manage, a second space for one project, a new channel, joining.
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NavSnapshot } from "../../../../../shared/communication/spaces";
import type { Conversation } from "../../shell/workspaceTypes";
import { JoinChannel } from "./JoinChannel";
import { NewChannelScreen } from "./NewChannelScreen";
import { SpaceEditScreen } from "./SpaceEditScreen";
import { SpacesScreen } from "./SpacesScreen";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  nav: {} as Record<string, unknown>,
  request: vi.fn(),
  say: vi.fn(),
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn(), canGoBack: () => true, dismissTo: vi.fn() },
  toggleSection: vi.fn(async () => {}),
  clock: 1_000_000,
}));
vi.mock("../../../client", () => ({ client: { request: env.request, endpoint: "https://test.invalid" } }));
vi.mock("../../../navStore", () => ({
  useConnectNav: () => ({
    nav: env.nav,
    reload: async () => {},
    toggleFavorite: vi.fn(),
    toggleSection: env.toggleSection,
  }),
}));
vi.mock("../../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../list/ChatRow", () => ({
  ChatRow: ({ chat, onPress }: { chat: { name: string }; onPress: () => void }) => (
    <button aria-label={chat.name} onClick={onPress} />
  ),
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({
    children,
    strip,
    floating,
    actions = [],
  }: {
    children?: ReactNode;
    strip?: ReactNode;
    floating?: ReactNode;
    actions?: { label: string; onPress: () => void }[];
  }) => (
    <main>
      {actions.map(({ label, onPress }) => (
        <button key={label} aria-label={label} onClick={onPress} />
      ))}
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

const snapshot = (more: Partial<NavSnapshot> = {}): NavSnapshot => ({
  spaces: [{ id: "s1", name: "Podium", kind: "project", position: 1, version: 4, projectId: "p1" }],
  categories: [
    { id: "k1", spaceId: "s1", name: "Drawings", position: 1, version: 1 },
    { id: "k2", spaceId: "s1", name: "Site", position: 2, version: 1 },
  ],
  favorites: ["r2"],
  collapsed: [],
  canCreateSpace: false,
  ...more,
});
const managed = (more: Partial<NavSnapshot> = {}) =>
  snapshot({
    canCreateSpace: true,
    spaces: [{ ...snapshot().spaces[0], canManage: true, canCreateChannel: true }],
    ...more,
  });
const room = (id: string, title: string, more: object = {}) => ({ id, title, kind: "channel", public: true, ...more });
const refusal = (status: number, code: string) => Object.assign(new Error("Server words"), { status, code });

let root: Root;
let host: HTMLElement;
/** What the server says is there, for the hook of the lists and for the pages that ask themselves. */
function serve(nav: NavSnapshot) {
  env.nav = nav as unknown as Record<string, unknown>;
  env.request.mockImplementation(async (path: string, method = "GET") => {
    if (path.endsWith("/nav")) return nav;
    if (path.includes("/attention")) return { conversations: [] };
    if (path.endsWith("/members") && method === "GET")
      return { members: [{ userId: "u2", role: "member", displayName: "Vikram Desai" }] };
    return {};
  });
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockImplementation(() => (env.clock += 1000)); // two taps are never one double tap
  serve(snapshot());
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id: "me" } },
    select: vi.fn(),
    refresh: vi.fn(async () => {}),
    setError: vi.fn(),
    listMore: false,
    conversations: [
      room("r1", "Facade", { spaceId: "s1", categoryId: "k1" }),
      room("r2", "News"),
      { ...room("r3", "Lunch"), kind: "group", public: false },
    ],
    work: {
      me: { id: "me", role: "member" },
      people: [
        { id: "me", name: "Asha Verma", active: true },
        { id: "u2", name: "Vikram Desai", title: "Head", active: true },
      ],
      projects: [{ id: "p1", name: "Podium" }, { id: "p2", name: "Tower" }],
      departments: [{ id: "d1", name: "Design" }],
    },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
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

describe("the list of spaces", () => {
  it("shows favourites first, and closes a part", async () => {
    await show(<SpacesScreen />);
    const parts = [...host.querySelectorAll('[data-testid="chat-section"]')].map((one) => one.getAttribute("aria-label"));
    expect(parts).toEqual(["Favourites, open", "Podium, open", "Drawings, open", "Site, open", "Groups, open"]);
    await press("Podium, open");
    expect(env.toggleSection).toHaveBeenCalledExactlyOnceWith("space:s1", true);
  });

  it("gives a member no New space and no Manage", async () => {
    await show(<SpacesScreen />);
    expect(find("More for spaces")).toBeUndefined();
    expect(find("More for Podium")).toBeUndefined();
    expect(host.innerHTML).not.toContain("New space");
  });

  it("gives a manager both", async () => {
    serve(managed());
    await show(<SpacesScreen />);
    await press("More for spaces");
    await press("New space");
    expect(env.router.push).toHaveBeenLastCalledWith({ pathname: "/chat/space", params: { company: "c" } });
    await press("More for Podium");
    await press("Manage space");
    expect(env.router.push).toHaveBeenLastCalledWith({ pathname: "/chat/space", params: { company: "c", id: "s1" } });
  });
});

describe("a space", () => {
  it("is closed for a member, also by its address", async () => {
    await show(<SpaceEditScreen />);
    expect(host.textContent).toContain("Only leaders of your company can make a space.");
    await show(<SpaceEditScreen key="s1" id="s1" />);
    expect(host.textContent).toContain("Only the managers of this space can change it.");
  });

  it("tells that the project has a space already", async () => {
    serve(managed());
    await show(<SpaceEditScreen />);
    expect(note()).toContain("Project is missing");
    await press("Project, required, nothing chosen");
    await press("Podium");
    expect((find("Name") as HTMLInputElement).value).toBe("Podium");
    env.request.mockRejectedValueOnce(refusal(409, "space_exists"));
    await press("Create space");
    expect(sent("POST")[0]).toEqual([
      "/companies/c/connect/v2/spaces",
      "POST",
      { name: "Podium", kind: "project", icon: "", memberIds: [], projectId: "p1", description: "" },
    ]);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("has a space already");
    expect(env.router.replace).not.toHaveBeenCalled();
  });

  it("shows the new state when somebody else was faster", async () => {
    serve(managed());
    await show(<SpaceEditScreen id="s1" />);
    await type("Name", "Mine");
    const theirs = { ...managed().spaces[0], name: "Theirs", version: 5 };
    serve(managed({ spaces: [theirs] }));
    env.request.mockRejectedValueOnce(refusal(409, "version_conflict"));
    await press("Save space");
    expect((find("Name") as HTMLInputElement).value).toBe("Theirs");
    expect(host.textContent).toContain("Someone changed this space at the same time");
    await type("Name", "Mine");
    await press("Save space");
    expect(sent("PATCH").at(-1)![2]).toEqual({ expectedVersion: 5, name: "Mine" });
  });

  it("changes its people and its categories", async () => {
    serve(managed());
    await show(<SpaceEditScreen id="s1" />);
    await act(async () => host.querySelector<HTMLElement>('[data-testid="space-add-category"]')!.click());
    await type("Category name", "Costs");
    await press("Save category");
    expect(sent("POST").at(-1)).toEqual(["/companies/c/connect/v2/spaces/s1/categories", "POST", { name: "Costs" }]);
  });

  const SPACE = "/companies/c/connect/v2/spaces/s1";

  it("makes a person manager, and takes a person out", async () => {
    serve(managed());
    await show(<SpaceEditScreen id="s1" />);
    // The row reads its words, it has no label of its own. The picture may have letters
    const row = () =>
      act(async () =>
        [...host.querySelectorAll<HTMLElement>('button,[role="button"]')]
          .find(({ textContent }) => textContent?.endsWith("Vikram DesaiMember"))!
          .click(),
      );
    await row();
    await press("Make manager");
    expect(sent("POST").at(-1)).toEqual([`${SPACE}/members`, "POST", { userId: "u2", role: "manager", active: true }]);
    await row();
    await press("Take out of the space");
    expect(sent("POST").at(-1)).toEqual([`${SPACE}/members`, "POST", { userId: "u2", role: "member", active: false }]);
  });

  it("puts the categories in another order, and deletes one after a question", async () => {
    serve(managed());
    await show(<SpaceEditScreen id="s1" />);
    const row = (name: string) =>
      act(async () =>
        [...host.querySelectorAll<HTMLElement>('button,[role="button"]')].find(({ textContent }) => textContent === name)!.click(),
      );
    await row("Drawings");
    expect(find("Move up")).toBeUndefined();
    await press("Move down");
    expect(sent("PATCH")).toEqual([
      [`${SPACE}/categories/k1`, "PATCH", { expectedVersion: 1, position: 2 }],
      [`${SPACE}/categories/k2`, "PATCH", { expectedVersion: 1, position: 1 }],
    ]);
    await row("Site");
    await press("Delete category");
    expect(host.textContent).toContain("Its channels stay in the space, without a category.");
    expect(sent("DELETE")).toHaveLength(0);
    await press("Delete category");
    expect(sent("DELETE")).toEqual([[`${SPACE}/categories/k2?expectedVersion=1`, "DELETE"]]);
  });

  it("archives a space after a question", async () => {
    serve(managed());
    await show(<SpaceEditScreen id="s1" />);
    await press("Archive space");
    expect(sent("PATCH")).toHaveLength(0);
    await press("Archive space");
    expect(sent("PATCH")).toEqual([[SPACE, "PATCH", { expectedVersion: 4, archived: true }]]);
  });

  it("makes a team space with its people, without a project", async () => {
    serve(managed());
    await show(<SpaceEditScreen />);
    await press("Team");
    await type("Name", "Welding");
    await press("People");
    await press("Vikram Desai");
    await press("Done");
    await press("Create space");
    const [path, , body] = sent("POST")[0];
    expect(path).toBe("/companies/c/connect/v2/spaces");
    expect(body).toMatchObject({ name: "Welding", kind: "team", memberIds: ["u2"] });
    expect(body).not.toHaveProperty("projectId");
  });
});

describe("a new channel", () => {
  it("needs a name, and people when it is private", async () => {
    await show(<NewChannelScreen />);
    expect(note()).toContain("Name is missing");
    await type("Name", "News of the site");
    expect(note()).toContain("No people chosen");
    await press("Announcement");
    expect(note()).toContain("Ready to create");
    env.request.mockResolvedValueOnce({ id: "r9" });
    await press("Create channel");
    expect(sent("POST")[0][2]).toMatchObject({
      kind: "channel",
      title: "News of the site",
      public: true,
      postingPolicy: "announcement",
      participantIds: [],
    });
    expect(env.router.replace).toHaveBeenCalledWith({ pathname: "/chat/[id]", params: { id: "r9", company: "c" } });
  });

  it("starts in the space it was opened from, with topic and category", async () => {
    serve(managed());
    await show(<NewChannelScreen spaceId="s1" categoryId="k1" />);
    await type("Name", "Glass");
    await type("Topic", "Panels of the south side");
    await press("Announcement");
    expect(find("Category")?.getAttribute("aria-label")).toBe("Category, Drawings");
    await press("Category");
    await press("Site");
    env.request.mockResolvedValueOnce({ id: "r9" });
    await press("Create channel");
    expect(sent("POST")[0][2]).toMatchObject({
      title: "Glass",
      topic: "Panels of the south side",
      spaceId: "s1",
      categoryId: "k2",
    });
  });

  it("is not for a viewer", async () => {
    env.w = { ...env.w, work: { ...(env.w.work as object), me: { id: "me", role: "viewer" } } };
    await show(<NewChannelScreen />);
    expect(host.textContent).toContain("You can only read chats");
  });
});

describe("joining a channel", () => {
  const channel = (permissions: object, more: object = {}) =>
    ({ ...room("r2", "News"), archived: false, version: 1, forwarding: "deny", permissions, ...more }) as unknown as Conversation;

  it("joins, and says who writes in an announcement channel", async () => {
    const onJoined = vi.fn();
    const news = channel({ joined: false, join: true }, { postingPolicy: "announcement" });
    await show(<JoinChannel conversation={news} onJoined={onJoined} />);
    expect(host.textContent).toContain("Only owners and moderators write here");
    await press("Join News");
    expect(env.request).toHaveBeenLastCalledWith("/companies/c/conversations/r2/join", "POST", {});
    expect(onJoined).toHaveBeenCalledOnce();
  });

  it("tells a banned person the reason, and shows nothing to a member", async () => {
    const onJoined = vi.fn();
    env.request.mockRejectedValueOnce(refusal(403, "room_banned"));
    await show(<JoinChannel conversation={channel({ joined: false, join: true })} onJoined={onJoined} />);
    await press("Join News");
    expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "refused", title: "You cannot join" }));
    expect(onJoined).not.toHaveBeenCalled();
    await show(<JoinChannel conversation={channel({ joined: true, join: false })} onJoined={onJoined} />);
    expect(host.textContent).toBe("");
  });
});
