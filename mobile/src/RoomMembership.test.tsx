// @vitest-environment happy-dom
// Connect 2.0 T020 on phones: the membership section offers what the server's
// room permissions allow, makes an owner hand over before leaving, shares an
// invitation link once, and the invitee can accept a pending invitation or a
// pasted link (never one for another company).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { RoomInvitationsInbox, RoomMembership } from "./RoomMembership";
import { NativeApiError } from "./client";
import { clearRoomInvitationCache } from "../../shared/communication/membership";

vi.mock("react-native", () => ({ Share: { share: vi.fn(async () => ({})) } }));
vi.mock("./GluestackUI", () => ({
  Box: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      onChange: (e: any) => onChangeText(e.target.value),
    }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, accessibilityLabel }: any) =>
    createElement("button", { onClick: onPress, "aria-label": accessibilityLabel ?? title }, title),
}));
vi.mock("./ConnectPresentation", () => ({ connectStyle: {} }));
const confirm = vi.hoisted(() => ({ answer: true }));
vi.mock("./confirmAction", () => ({ confirmAction: async () => confirm.answer }));
vi.mock("./client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { NativeApiError, client: { endpoint: "https://app.example", request: vi.fn() } };
});

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  clearRoomInvitationCache();
  confirm.answer = true;
});

async function render(node: React.ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  await act(async () => {});
  return host;
}
function button(label: string) {
  const b = [...host!.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === label);
  if (!b) throw new Error(`no button ${label}: ${host!.textContent}`);
  return b;
}
async function press(label: string) {
  await act(async () => button(label).click());
  await act(async () => {});
}
const labels = () => [...host!.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));

const room = (over: Record<string, unknown> = {}) =>
  ({
    id: "r1",
    kind: "channel",
    title: "ops",
    public: false,
    archived: false,
    version: 3,
    permissions: { joined: true, join: false, leave: true, invite: true, ban: false, setHistoryVisibility: false },
    ...over,
  }) as any;
const people = [
  { id: "me", name: "Me", active: true },
  { id: "bob", name: "Bob", active: true },
  { id: "cara", name: "Cara", active: true },
];

it("an owner must pick a new owner before leaving, and the leave sends the handover", async () => {
  const request = vi.fn(async (path: string) => (path.endsWith("/invitations") ? { invitations: [] } : {}));
  const onError = vi.fn();
  const onChanged = vi.fn();
  await render(
    createElement(RoomMembership, {
      company: "c1",
      conversation: room(),
      members: [
        { userId: "me", role: "owner", active: true },
        { userId: "bob", role: "member", active: true },
      ],
      me: "me",
      people,
      onChanged,
      onError,
      request: request as any,
    }),
  );
  await press("Leave room");
  expect(onError).toHaveBeenCalledWith("Choose a new owner before you leave.");
  expect(request.mock.calls.some(([p]) => p.endsWith("/leave"))).toBe(false);

  await press("Make Bob the new owner");
  await press("Leave room");
  expect(request).toHaveBeenCalledWith("/companies/c1/conversations/r1/leave", "POST", { transferTo: "bob" });
  expect(onChanged).toHaveBeenCalled();
});

it("an invitation link is shared once and never shown on screen", async () => {
  const token = "cri_" + "a".repeat(64);
  const request = vi.fn(async (path: string, method?: string) =>
    method === "POST" ? { invitation: { id: "rinv_1" }, token } : { invitations: [] },
  );
  const share = vi.fn(async (_message: string) => {});
  await render(
    createElement(RoomMembership, {
      company: "c1",
      conversation: room(),
      members: [{ userId: "me", role: "owner", active: true }],
      me: "me",
      people,
      onChanged: () => {},
      onError: () => {},
      request: request as any,
      share,
    }),
  );
  expect(labels()).toContain("Invite Bob");
  await press("Invite Bob");
  expect(request).toHaveBeenCalledWith("/companies/c1/conversations/r1/invitations", "POST", { userId: "bob" });
  expect(share).toHaveBeenCalledTimes(1);
  expect(share.mock.calls[0][0]).toContain(token);
  expect(share.mock.calls[0][0]).toContain("company=c1");
  expect(host!.textContent).not.toContain(token);
});

it("offers only what the server's permissions allow, and an old server offers nothing new", async () => {
  const request = vi.fn(async () => ({}));
  await render(
    createElement(RoomMembership, {
      company: "c1",
      conversation: room({ public: true, permissions: undefined }),
      members: [],
      me: "me",
      people,
      onChanged: () => {},
      onError: () => {},
      request: request as any,
    }),
  );
  expect(labels()).toEqual([]);
  expect(request).not.toHaveBeenCalled();

  act(() => root!.unmount());
  host!.remove();
  await render(
    createElement(RoomMembership, {
      company: "c1",
      conversation: room({
        public: true,
        permissions: { joined: false, join: true, leave: false, invite: false, ban: false, setHistoryVisibility: false },
      }),
      members: [],
      me: "me",
      people,
      onChanged: () => {},
      onError: () => {},
      request: request as any,
    }),
  );
  expect(labels()).toEqual(["Join channel"]);
  await press("Join channel");
  expect(request).toHaveBeenCalledWith("/companies/c1/conversations/r1/join", "POST", {});
});

it("shows the history visibility control only when the change away from the current value is allowed", async () => {
  const owner = { joined: true, setHistoryVisibility: true, setHistoryFromJoin: true, setHistoryFull: false };
  const props = (historyVisibility: string) => ({
    company: "c1",
    conversation: room({ public: true, historyVisibility, permissions: owner }),
    members: [],
    me: "me",
    people,
    onChanged: () => {},
    onError: () => {},
    request: vi.fn(async () => ({})) as any,
  });
  await render(createElement(RoomMembership, props("from_join")));
  expect(labels()).not.toContain("Full history");
  act(() => root!.unmount());
  host!.remove();
  await render(createElement(RoomMembership, props("full")));
  expect(labels()).toContain("From when they join");
});

it("a moderator bans only after confirming, and a ban error reads plainly", async () => {
  const request = vi.fn(async (path: string, method?: string) => {
    if (method === "POST") throw new NativeApiError(403, "room_banned", "forbidden");
    return { bans: [] };
  });
  const onError = vi.fn();
  await render(
    createElement(RoomMembership, {
      company: "c1",
      conversation: room({
        public: true,
        permissions: { joined: true, join: false, leave: true, invite: false, ban: true, setHistoryVisibility: false },
      }),
      members: [{ userId: "me", role: "member", active: true }],
      me: "me",
      people,
      onChanged: () => {},
      onError,
      request: request as any,
    }),
  );
  confirm.answer = false;
  await press("Ban Bob");
  expect(request.mock.calls.some(([, m]) => m === "POST")).toBe(false);
  confirm.answer = true;
  await press("Ban Bob");
  expect(request).toHaveBeenCalledWith("/companies/c1/conversations/r1/bans", "POST", { userId: "bob", reason: "" });
  expect(onError).toHaveBeenCalledWith("A moderator banned you from this channel.");
});

it("the invitee accepts a pending invitation and opens the room", async () => {
  const request = vi.fn(async (path: string) =>
    path.endsWith("/accept")
      ? { conversationId: "r9" }
      : { invitations: [{ id: "rinv_1", status: "pending", roomTitle: "Board", conversationId: "r9", createdAt: "2026-01-01T00:00:00Z", expiresAt: "2999-01-01T00:00:00Z" }] },
  );
  const onJoined = vi.fn();
  await render(
    createElement(RoomInvitationsInbox, { company: "c1", user: "me", onJoined, onError: () => {}, request: request as any }),
  );
  expect(host!.textContent).toContain("Board");
  await press("Accept invitation to Board");
  expect(request).toHaveBeenCalledWith("/companies/c1/connect/v2/room-invitations/rinv_1/accept", "POST", {});
  expect(onJoined).toHaveBeenCalledWith("r9");
  expect(host!.textContent).not.toContain("Board");
});

it("a pasted link is accepted by token, and a link for another company is not offered", async () => {
  const token = "cri_" + "b".repeat(64);
  const request = vi.fn(async (path: string) => {
    if (path.endsWith("/accept")) throw new NativeApiError(410, "invitation_unavailable", "gone");
    return { invitations: [] };
  });
  const onError = vi.fn();
  await render(
    createElement(RoomInvitationsInbox, { company: "c1", user: "me", onJoined: () => {}, onError, request: request as any }),
  );
  await press("Use an invitation link");
  const input = host!.querySelector("input")!;
  const type = async (value: string) =>
    act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

  await type(`https://app.example/#connect?company=other&roomInvite=${token}`);
  expect(labels()).not.toContain("Accept invitation");

  await type(`https://app.example/#connect?company=c1&roomInvite=${token}`);
  await press("Accept invitation");
  expect(request).toHaveBeenCalledWith("/companies/c1/connect/v2/room-invitations/accept", "POST", { token });
  expect(onError).toHaveBeenCalledWith("This invitation was already used, revoked or has expired.");
  // A failed accept keeps the link so the person can see what they pasted.
  expect(host!.querySelector("input")).not.toBeNull();
});
