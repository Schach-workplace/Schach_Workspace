// @vitest-environment happy-dom
// M7-T13: the rights of a chat, and the requests that change its people and rules.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "../../shell/workspaceTypes";
import { useChatDetails, type ChatDetails } from "./useChatDetails";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  meta: {} as { conversation: object; members: { userId: string; role: string; epoch: number }[]; permissions: object },
  w: {
    company: "c",
    session: { user: { id: "me" } },
    refresh: vi.fn(async () => {}),
    conversations: [{ id: "dm-neha", kind: "dm", peerId: "neha" }],
    work: { me: { role: "member" }, people: [] as object[], departments: [] },
  },
}));
vi.mock("../../../client", () => ({
  client: { request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));

const room = {
  id: "r", title: "Phoenix", kind: "group", public: false, archived: false, version: 4, forwarding: "selected",
} as Conversation;
const onChanged = vi.fn(async () => {});

let root: Root;
let details: ChatDetails;
function Probe({ conversation }: { conversation: Conversation }) {
  const now = useChatDetails(conversation, onChanged);
  useLayoutEffect(() => {
    details = now;
  });
  return null;
}
const open = (conversation = room) => act(async () => root.render(<Probe conversation={conversation} />));
const sent = () => env.request.mock.calls.filter(([, method]) => method);
function role(mine: string, permissions: object = { manage: ["owner", "moderator"].includes(mine), leave: true }) {
  env.meta = {
    conversation: { version: 5 },
    members: [
      { userId: "me", role: mine, epoch: 1 },
      { userId: "neha", role: mine === "owner" ? "member" : "owner", epoch: 1 },
      { userId: "joseph", role: "member", epoch: 1 },
    ],
    permissions,
  };
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  onChanged.mockClear();
  env.request.mockReset().mockImplementation(async (_path: string, method?: string) => (method ? { id: "new" } : env.meta));
  env.w.work.me.role = "member";
  env.w.work.people = [
    { id: "me", name: "Rohan", active: true, role: "member" },
    { id: "neha", name: "Neha", active: true, role: "member" },
    { id: "joseph", name: "Joseph", active: true, role: "viewer" },
    { id: "asha", name: "Asha", active: true, role: "member" },
    { id: "gone", name: "Gone", active: false, role: "member" },
  ];
  role("owner");
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

describe("rights", () => {
  it.each([
    ["owner", { manage: true, owner: true, forwarding: true, archive: true, leave: true }],
    ["moderator", { manage: true, owner: false, forwarding: false, archive: true, leave: true }],
    ["member", { manage: false, owner: false, forwarding: false, archive: false, leave: true }],
    ["viewer", { manage: false, owner: false, forwarding: false, archive: false, leave: true }],
  ])("shows a %s what the server allows", async (mine, rights) => {
    role(mine);
    await open();
    expect(details.rights).toMatchObject({ ...rights, block: false });
  });

  it("gives a viewer of the company no right to change", async () => {
    env.w.work.me.role = "viewer";
    await open();
    expect(details.rights).toMatchObject({ manage: false, owner: false, forwarding: false, archive: false });
  });

  it("lets nobody leave a direct chat, but block the person", async () => {
    await open({ ...room, kind: "dm", peerId: "neha" });
    expect(details.rights).toMatchObject({ manage: false, leave: false, block: true });
  });

  it("knows who can own the chat next, and who is not in it", async () => {
    await open();
    expect(details.nextOwners.map(({ userId }) => userId)).toEqual(["neha"]); // Joseph is a viewer of the company
    expect(details.others.map(({ id }) => id)).toEqual(["asha"]);
  });
});

describe("changes", () => {
  it("sends the newest version with each change, then reads the chat again", async () => {
    await open();
    await act(async () => void (await details.setRole("neha", "moderator")));
    expect(sent()).toEqual([
      ["/companies/c/conversations/r/members", "POST", { expectedVersion: 5, userId: "neha", active: true, role: "moderator" }],
    ]);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("adds people one after the other, each with the version of that moment", async () => {
    await open();
    env.request.mockImplementation(async (_path: string, method?: string) => {
      if (method) env.meta = { ...env.meta, conversation: { version: 6 } };
      return env.meta;
    });
    await act(async () => void (await details.add(["asha", "ravi"])));
    expect(sent().map(([, , body]) => [body.userId, body.expectedVersion])).toEqual([["asha", 5], ["ravi", 6]]);
  });

  it("keeps the reason when the server refuses", async () => {
    await open();
    env.request.mockImplementation(async (_path: string, method?: string) => {
      if (method) throw new Error("Lift the ban before adding this person.");
      return env.meta;
    });
    let took = true;
    await act(async () => void (took = await details.add(["asha"])));
    expect(took).toBe(false);
    expect(details.error).toBe("Lift the ban before adding this person.");
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("leaves with the next owner, archives and blocks", async () => {
    await open({ ...room, peerId: "neha" });
    await act(async () => void (await details.leave("neha")));
    await act(async () => void (await details.archive(true)));
    await act(async () => void (await details.block(true)));
    expect(sent()).toEqual([
      ["/companies/c/conversations/r/leave", "POST", { transferTo: "neha" }],
      ["/companies/c/conversations/r", "PATCH", { expectedVersion: 5, archived: true }],
      ["/companies/c/communication/blocks", "POST", { userId: "neha", blocked: true }],
    ]);
  });

  it("opens the direct chat that is there, or makes one", async () => {
    await open();
    let chat = "";
    await act(async () => void (chat = await details.directChat("neha")));
    expect(chat).toBe("dm-neha");
    expect(sent()).toHaveLength(0);
    await act(async () => void (chat = await details.directChat("joseph")));
    expect(chat).toBe("new");
    expect(sent()[0][2]).toEqual({ kind: "dm", public: false, participantIds: ["joseph"] });
  });

  it("says when the people could not be read, and reads them again", async () => {
    env.request.mockRejectedValueOnce(new Error("Network request failed"));
    await open();
    expect(details).toMatchObject({ ready: false, failed: true });
    await act(async () => details.retry());
    expect(details).toMatchObject({ ready: true, failed: false });
  });
});
