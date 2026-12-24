// @vitest-environment happy-dom
// C-CHAT-18: the invitation card. Join and Decline work once, and a used invitation says so. A pasted link works too.
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearRoomInvitationCache } from "../../../../../shared/communication/membership";
import { InvitationCard } from "./InvitationCard";
import { InvitationLinkSheet } from "./InvitationLinkSheet";
import { useInvitations } from "./useInvitations";

const env = vi.hoisted(() => ({ request: vi.fn(), say: vi.fn(), clock: 0 }));
vi.mock("../../../client", () => ({ client: { endpoint: "https://one.test", generation: 1, request: env.request } }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
}));
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ title, error, actions, children }: { title: string; error?: string; actions?: ReactNode; children: ReactNode }) =>
    createElement("section", { role: "dialog" }, createElement("h2", {}, title), error, children, actions),
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => await vi.importActual("react-native-web"));

const BASE = "/companies/c/connect/v2/room-invitations";
const invitation = {
  id: "i1", conversationId: "r1", inviteeId: "me", invitedBy: "u2", status: "pending",
  createdAt: "2026-01-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z",
  roomTitle: "Podium drawings", inviterName: "Meera Iyer",
};
const onJoined = vi.fn();
let answer: () => Promise<object>;
let root: Root;
let host: HTMLElement;

function Cards() {
  const { rows, busy, join, decline } = useInvitations({ company: "c", userId: "me", onJoined });
  return rows.map((row) => (
    <InvitationCard
      key={row.id}
      invitation={row}
      busy={busy === row.id}
      onJoin={() => void join(row.id)}
      onDecline={() => void decline(row.id)}
    />
  ));
}
const show = () => act(async () => root.render(<Cards />));
const button = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
const press = (label: string) => act(async () => button(label).click());
const answers = () => env.request.mock.calls.filter(([, method]) => method === "POST").map(([path]) => path);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  clearRoomInvitationCache();
  // The time between two presses is long, so only the page itself can stop the second one
  vi.spyOn(Date, "now").mockImplementation(() => 1_800_000_000_000 + (env.clock += 1000));
  answer = async () => ({ conversationId: "r1" });
  env.request.mockImplementation((_path: string, method?: string) =>
    method === "POST" ? answer() : Promise.resolve({ invitations: [invitation] }),
  );
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
});

it("joins once and opens the chat", async () => {
  let finish!: (value: object) => void;
  answer = () => new Promise((resolve) => (finish = resolve));
  await show();
  expect(host.textContent).toContain("Podium drawings");
  expect(host.textContent).toContain("Meera Iyer invites you to this chat.");
  await press("Join Podium drawings");
  await press("Join Podium drawings");
  await press("Decline the invitation to Podium drawings");
  expect(answers()).toEqual([`${BASE}/i1/accept`]);
  await act(async () => finish({ conversationId: "r1" }));
  expect(onJoined).toHaveBeenCalledExactlyOnceWith("r1");
  expect(host.textContent).toBe("");
});

it("declines without opening the chat", async () => {
  await show();
  await press("Decline the invitation to Podium drawings");
  expect(answers()).toEqual([`${BASE}/i1/decline`]);
  expect(onJoined).not.toHaveBeenCalled();
  expect(host.textContent).toBe("");
});

it("says that an invitation was used, and takes the card away", async () => {
  answer = async () => {
    throw Object.assign(new Error("Gone"), { status: 410, code: "invitation_unavailable" });
  };
  await show();
  await press("Join Podium drawings");
  expect(env.say).toHaveBeenCalledExactlyOnceWith({
    kind: "missing",
    title: "This invitation was used, taken back or is too old",
    detail: "Ask for a new one.",
  });
  expect(host.textContent).toBe("");
});

describe("a pasted link", () => {
  const token = `cri_${"a".repeat(64)}`;
  const onClose = vi.fn();
  function LinkSheet() {
    const { busy, joinWithToken } = useInvitations({ company: "c", userId: "me", onJoined });
    return <InvitationLinkSheet company="c" busy={busy === "link"} onJoin={joinWithToken} onClose={onClose} />;
  }
  const field = () => host.querySelector<HTMLInputElement>("input")!;
  const paste = (link: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), link);
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("joins with the token of the link", async () => {
    await act(async () => root.render(<LinkSheet />));
    await paste(`https://app.example/#connect?company=c&roomInvite=${token}`);
    await press("Join");
    expect(env.request).toHaveBeenLastCalledWith(`${BASE}/accept`, "POST", { token });
    expect(onJoined).toHaveBeenCalledExactlyOnceWith("r1");
  });

  it("sends nothing for another company or for words that are no link", async () => {
    await act(async () => root.render(<LinkSheet />));
    await press("Join");
    expect(host.textContent).toContain("Paste the link first.");
    await paste("see you at the site");
    await press("Join");
    expect(host.textContent).toContain("This is not an invitation link.");
    await paste(`https://app.example/#connect?company=other&roomInvite=${token}`);
    await press("Join");
    expect(host.textContent).toContain("This link belongs to another company. Switch the company first.");
    expect(answers()).toEqual([]);
  });

  it("says that the link was used, and keeps the sheet open", async () => {
    answer = async () => {
      throw Object.assign(new Error("Gone"), { status: 410, code: "invitation_unavailable" });
    };
    await act(async () => root.render(<LinkSheet />));
    await paste(token);
    await press("Join");
    expect(host.textContent).toContain("This invitation was used, taken back or is too old. Ask for a new one.");
    expect(field().value).toBe(token);
    expect(onJoined).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

it("keeps the card when the server failed", async () => {
  answer = async () => {
    throw Object.assign(new Error("Server error"), { status: 500, code: "internal" });
  };
  await show();
  await press("Join Podium drawings");
  expect(env.say).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("Podium drawings");
});
