// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EMPTY_NAV, type NavSnapshot } from "../../../../../shared/communication/spaces";
import { clearCompanyPeople } from "../../../../../shared/communication/companyPeople";
import { useNewChat, type NewChatPlace, type NewChatWorkspace } from "./useNewChat";

const env = vi.hoisted(() => ({ request: vi.fn(), directory: vi.fn() }));
vi.mock("../../../client", () => ({
  client: {
    request: (path: string, ...rest: unknown[]) =>
      path.includes("/search/people") ? env.directory(path) : env.request(path, ...rest),
  },
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => w }));

const refresh = vi.fn(async () => {});
const onOpen = vi.fn();
const w = {
  company: "c",
  session: { user: { id: "me" } },
  work: {
    me: { role: "member" },
    people: [
      { id: "me", name: "Me", active: true },
      { id: "alex", name: "Alex Roy", active: true },
      { id: "old", name: "Alex Old", active: false },
      { id: "sam", name: "Sam Lee", active: true },
    ],
  },
  refresh,
} as unknown as NewChatWorkspace;
const nav: NavSnapshot = {
  ...EMPTY_NAV,
  spaces: [
    { id: "s1", name: "Sites", kind: "team", position: 1, canCreateChannel: true },
    { id: "s2", name: "Closed", kind: "team", position: 2, canCreateChannel: false },
  ],
  categories: [{ id: "k1", spaceId: "s1", name: "North", position: 1 }],
};
let state: ReturnType<typeof useNewChat>;
let root: Root;

function Probe({ initial }: { initial: NewChatPlace | null }) {
  const chat = useNewChat(w, { nav, initial, onOpen });
  useLayoutEffect(() => {
    state = chat;
  });
  return null;
}
const render = (initial: NewChatPlace | null = null) =>
  act(async () => root.render(createElement(Probe, { initial })));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.request.mockResolvedValue({ id: "new" });
  clearCompanyPeople();
  env.directory.mockResolvedValue({ people: [] });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
});

it("makes one chat for two presses and opens it after the list was read", async () => {
  await render();
  let answer!: (chat: { id: string }) => void;
  env.request.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  await act(async () => {
    void state.create(["alex"]);
    void state.create(["alex"]);
  });
  expect(env.request).toHaveBeenCalledOnce();
  expect(env.request).toHaveBeenCalledWith("/companies/c/conversations", "POST", {
    kind: "dm",
    public: false,
    participantIds: ["alex"],
  });
  expect(state.busy).toBe(true);
  expect(onOpen).not.toHaveBeenCalled();
  await act(async () => answer({ id: "new" }));
  expect(refresh).toHaveBeenCalledOnce();
  expect(onOpen).toHaveBeenCalledWith("new");
  expect(state.busy).toBe(false);
});

it("shows only active other people, and a group needs a name and people", async () => {
  await render();
  expect(state.people.map((person) => person.id)).toEqual(["alex", "sam"]);
  await act(async () => state.setSearch(" alex "));
  expect(state.people.map((person) => person.id)).toEqual(["alex"]);
  await act(async () => state.setKind("group"));
  await act(async () => state.setTitle(" Site team "));
  expect(state.ready).toBe(false);
  await act(async () => state.toggle("alex"));
  await act(async () => state.toggle("sam"));
  await act(async () => state.toggle("sam"));
  expect(state).toMatchObject({ ids: ["alex"], ready: true });
  await act(async () => state.create());
  expect(env.request.mock.calls[0][2]).toEqual({
    kind: "group",
    title: "Site team",
    public: false,
    participantIds: ["alex"],
  });
  // Another kind starts again with nobody chosen.
  await act(async () => state.setKind("channel"));
  expect(state.ids).toEqual([]);
});

it("offers everybody of the company, also people of other departments", async () => {
  env.directory.mockResolvedValue({
    people: [
      { id: "me", name: "Me" }, { id: "alex", name: "Alex Roy" }, { id: "old", name: "Alex Old" },
      { id: "fin", name: "Asha Finance", title: "Accountant" },
    ],
  });
  await render();
  expect(state.people.map(({ id, title }) => [id, title])).toEqual([
    ["alex", undefined], ["fin", "Accountant"], ["sam", undefined],
  ]);
  expect(state.readPeopleAgain).toBeUndefined();
});

it("keeps the known people and can read again when the list of the company fails", async () => {
  env.directory.mockRejectedValue(new Error("No internet"));
  await render();
  expect(state.people.map(({ id }) => id)).toEqual(["alex", "sam"]);
  env.directory.mockResolvedValue({ people: [{ id: "fin", name: "Asha Finance" }] });
  await act(async () => state.readPeopleAgain?.());
  expect(state.people.map(({ id }) => id)).toEqual(["alex", "fin", "sam"]);
});

it("makes a channel in its space, and another space takes the category away", async () => {
  await render({ spaceId: "s1", categoryId: "k1" });
  expect(state.kind).toBe("channel");
  expect(state.spaces.map((space) => space.id)).toEqual(["s1"]);
  expect(state.categories.map((category) => category.id)).toEqual(["k1"]);
  await act(async () => {
    state.setTitle("News");
    state.setTopic(" Weekly ");
    state.setChannelKind("announcement");
  });
  // Everyone can read it, so nobody has to be chosen.
  expect(state).toMatchObject({ publicChannel: true, ready: true });
  await act(async () => state.create());
  expect(env.request.mock.calls[0][2]).toEqual({
    kind: "channel",
    title: "News",
    public: true,
    participantIds: [],
    postingPolicy: "announcement",
    spaceId: "s1",
    categoryId: "k1",
    topic: "Weekly",
  });
  await act(async () => state.setSpaceId(""));
  expect(state).toMatchObject({ spaceId: "", categoryId: "", categories: [] });
});

it("keeps everything after an error and can try again", async () => {
  await render();
  env.request.mockRejectedValueOnce(new Error("Something went wrong."));
  await act(async () => state.create(["sam"]));
  expect(state).toMatchObject({ error: "Something went wrong.", busy: false });
  expect(onOpen).not.toHaveBeenCalled();
  await act(async () => state.create(["sam"]));
  expect(state.error).toBe("");
  expect(onOpen).toHaveBeenCalledWith("new");
});

it("opens nothing after the page closed", async () => {
  await render();
  let answer!: (chat: { id: string }) => void;
  env.request.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  await act(async () => void state.create(["alex"]));
  await act(async () => root.unmount());
  await act(async () => answer({ id: "new" }));
  expect(onOpen).not.toHaveBeenCalled();
  root = createRoot(document.createElement("div"));
});
