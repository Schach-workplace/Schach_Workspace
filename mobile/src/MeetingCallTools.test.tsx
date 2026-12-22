// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./client", () => ({ client: { request: h.request } }));
vi.mock("./GluestackUI", () => ({ Box: ({ children }: any) => createElement("div", {}, children) }));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress }: any) => createElement("button", { onClick: onPress }, title),
}));
vi.mock("./MeetingLiveSheet", () => ({
  default: ({ occurrenceId, onClose }: any) =>
    createElement("button", { onClick: onClose }, "Activity " + occurrenceId),
}));
vi.mock("./MeetingModerationSheet", () => ({
  default: ({ occurrenceId, onClose }: any) => createElement("button", { onClick: onClose }, "People " + occurrenceId),
}));
vi.mock("./MeetingLobbySheet", () => ({
  default: ({ occurrenceId, onClose }: any) => createElement("button", { onClick: onClose }, "Lobby " + occurrenceId),
}));
vi.mock("./LiveMeetingInvites", () => ({
  default: ({ occurrenceId }: any) => createElement("div", {}, "Invite " + occurrenceId),
}));
vi.mock("./PrivateMeetingNotes", () => ({ default: () => null }));
import MeetingCallTools from "./MeetingCallTools";
import { openActiveMeetingLobby } from "./meetingLobbyNotice";

it("offers both waiting members and guests in the host's active lobby and opens occurrence tools", async () => {
  h.request.mockImplementation(async (path: string) =>
    path.includes("/lobby")
      ? {
          lobby: {
            occurrenceId: "o",
            canManage: true,
            lobbyMode: "everyone",
            capacity: 100,
            seatsTaken: 1,
            version: 1,
          },
          you: { state: "host", canRequest: true },
          entries: [
            { id: "member", kind: "member", userId: "u", state: "waiting", version: 1 },
            { id: "guest", kind: "guest", displayName: "Guest", guest: true, state: "waiting", version: 1 },
          ],
        }
      : {
          occurrenceId: "o",
          state: "live",
          live: true,
          admitted: true,
          canHost: true,
          me: { kind: "member", key: "m:host" },
          chat: [],
          hands: [],
          reactions: [],
          polls: [],
          chatCursor: 0,
          reactionCursor: 0,
          pollAfterMs: 5000,
        },
  );
  const host = document.createElement("div"),
    root = createRoot(host);
  const button = (label: string) => [...host.querySelectorAll("button")].find((item) => item.textContent === label);
  try {
    await act(async () =>
      root.render(
        <MeetingCallTools
          company="c"
          meetingId="m"
          occurrenceId="o"
          title="Meeting"
          names={(id) => id}
          userId="host"
        />,
      ),
    );
    expect(button("Lobby (2 waiting)")).toBeTruthy();
    expect(openActiveMeetingLobby({ company: "c", meetingId: "m", occurrenceId: "other" })).toBe(false);
    await act(async () => {
      expect(openActiveMeetingLobby({ company: "c", meetingId: "m", occurrenceId: "o" })).toBe(true);
    });
    expect(button("Lobby o")).toBeTruthy();
    await act(async () => button("Lobby o")!.click());
    await act(async () => button("Chat & activity")!.click());
    expect(button("Activity o")).toBeTruthy();
    await act(async () => button("Activity o")!.click());
    await act(async () => button("People")!.click());
    expect(button("People o")).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
  }
});

const hostLobby = {
  lobby: { occurrenceId: "o", canManage: true, lobbyMode: "everyone", capacity: 100, seatsTaken: 1, version: 1 },
  you: { state: "host", canRequest: true },
  entries: [{ id: "member", kind: "member", userId: "u", state: "waiting", version: 1 }],
};
const liveTools = (
  <MeetingCallTools company="c" meetingId="m" occurrenceId="o" title="Demo" names={(id) => id} userId="host" />
);

it("keeps the host lobby mounted across transient failures and closes it on loss of access", async () => {
  vi.useFakeTimers();
  const host = document.createElement("div"),
    root = createRoot(host);
  let online = true,
    manager = true;
  h.request.mockImplementation(async (path: string) => {
    if (!path.includes("/lobby")) return {};
    if (!online) throw Error("offline");
    return { ...hostLobby, lobby: { ...hostLobby.lobby, canManage: manager } };
  });
  const tick = async () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
  try {
    await act(async () => root.render(liveTools));
    await act(async () => {
      expect(openActiveMeetingLobby({ company: "c", meetingId: "m", occurrenceId: "o" })).toBe(true);
    });
    expect(host.textContent).toContain("Lobby o");
    online = false;
    await tick();
    expect(host.textContent).toContain("Lobby o");
    expect(host.textContent).toContain("reconnecting");
    online = true;
    await tick();
    expect(host.textContent).not.toContain("reconnecting");
    manager = false;
    await tick();
    expect(host.textContent).not.toContain("Lobby");
    expect(host.textContent).not.toContain("Invite people");
    manager = true;
    await tick();
    expect(host.textContent).not.toContain("Lobby o");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it("shows waiting guests and opens invitations without waiting for live chat", async () => {
  const host = document.createElement("div"),
    root = createRoot(host);
  h.request.mockImplementation((path: string) =>
    path.includes("/lobby") ? Promise.resolve(hostLobby) : new Promise(() => {}),
  );
  try {
    await act(async () => root.render(liveTools));
    expect(host.textContent).toContain("Lobby (1 waiting)");
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Invite people")!.click());
    expect(host.textContent).toContain("Invite o");
  } finally {
    await act(async () => root.unmount());
  }
});
