// @vitest-environment happy-dom
// T038 on mobile: the host's lobby sheet (one list for members and guests,
// turn away, remove, mode, seat errors) and the read-only view for others.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ request: vi.fn() }));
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
  return { NativeApiError, client: { request: h.request } };
});
const form = vi.hoisted(() => ({ typed: vi.fn(), sent: vi.fn() }));
vi.mock("./features/shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    form.typed(typed);
    return form.sent;
  },
}));
vi.mock("./GluestackUI", () => ({
  Text: ({ children }: any) => createElement("span", {}, children),
  Box: ({ children, accessibilityLabel }: any) => createElement("div", { "aria-label": accessibilityLabel }, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      onChange: (e: any) => onChangeText(e.target.value),
    }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Sheet: ({ children, title }: any) => createElement("section", { "aria-label": title }, children),
  Action: ({ title, onPress, disabled }: any) => createElement("button", { onClick: onPress, disabled }, title),
}));
vi.mock("./MobileUI", () => ({
  StatusNotice: ({ children }: any) => createElement("p", { role: "alert" }, children),
}));
vi.mock("./copy", () => ({ copy: {} }));

import MeetingLobbySheet from "./MeetingLobbySheet";
import { NativeApiError } from "./client";

const view = (canManage: boolean, lobbyMode = "guests") => ({
  lobby: { occurrenceId: "o1", locked: false, lobbyMode, capacity: 4, seatsTaken: 2, version: 3, canManage },
  you: { state: canManage ? "host" : "admitted", canRequest: false },
  entries: [
    { id: "mlbe_1", kind: "member", userId: "u_alice", guest: false, state: "admitted", version: 2 },
    { id: "mlbe_2", kind: "member", userId: "u_bob", guest: false, state: "waiting", version: 5 },
    { id: "mgst_1", kind: "guest", displayName: "Sam", guest: true, state: "waiting", version: 1 },
  ],
  pollAfterMs: 3000,
});
const names = (id: string) => ({ u_alice: "Alice", u_bob: "Bob" })[id] ?? "?";

let node: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.request.mockReset();
  node = document.createElement("div");
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount());
});

const buttons = (title: string) => [...node.querySelectorAll("button")].filter((b) => b.textContent === title);
const render = (pollMs = 60_000) =>
  act(async () =>
    root.render(
      <MeetingLobbySheet
        company="co"
        meetingId="m1"
        occurrenceId="o1"
        title="Weekly"
        names={names}
        onClose={vi.fn()}
        pollMs={pollMs}
      />,
    ),
  );

it("shows who waits and who is in, without host actions for others", async () => {
  h.request.mockResolvedValue(view(false));
  await render();
  expect(node.textContent).toContain("Waiting (2)");
  expect(node.textContent).toContain("In the meeting (1)");
  expect(node.textContent).toContain("Sam (guest)");
  expect(node.textContent).toContain("Bob");
  expect(node.textContent).toContain("2 of 3 seats taken");
  expect(node.querySelectorAll("button")).toHaveLength(0);
});

it("host turns away and removes with each entry's version, and switches who waits", async () => {
  h.request.mockImplementation(async (path: string) => (path.includes("/lobby?") ? view(true) : {}));
  await render();
  // Waiting order: Bob (member), then Sam (guest); turn Bob away.
  await act(async () => buttons("Turn away")[0]!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/m1/lobby/mlbe_2/reject", "POST", {
    expectedVersion: 5,
  });
  await act(async () => buttons("Remove")[0]!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/m1/lobby/mlbe_1/remove", "POST", {
    expectedVersion: 2,
  });
  await act(async () => buttons("Everyone waits")[0]!.click());
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/m1/lobby/settings", "POST", {
    occurrenceId: "o1",
    lobbyMode: "everyone",
  });
});

it("explains a full meeting and keeps the list", async () => {
  h.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/admit")) throw new NativeApiError(409, "meeting_full", "full");
    return view(true);
  });
  await render();
  await act(async () => buttons("Admit")[0]!.click());
  const alert = node.querySelector('[role="alert"]');
  expect(alert?.textContent).toMatch(/full/i);
  expect(node.textContent).toContain("Waiting (2)");
});

it("shows the installation ceiling and saves only a valid capacity", async () => {
  const lobby = view(true);
  h.request.mockResolvedValue({ ...lobby, lobby: { ...lobby.lobby, capacity: 10, maxCapacity: 10 } });
  await render();
  const seats = node.querySelector<HTMLInputElement>('input[aria-label="Seats"]')!;
  expect(seats.value).toBe("10");
  const editSeats = async (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(seats, value);
      seats.dispatchEvent(new Event("input", { bubbles: true }));
      seats.dispatchEvent(new Event("change", { bubbles: true }));
    });
  await editSeats("11");
  await act(async () => buttons("Save seats")[0]!.click());
  expect(node.textContent).toContain("2 to 10");
  expect(h.request.mock.calls.some((c) => c[0].endsWith("/settings"))).toBe(false);
  await editSeats("8");
  expect(form.typed).toHaveBeenLastCalledWith(true);
  expect(form.sent).not.toHaveBeenCalled();
  await act(async () => buttons("Save seats")[0]!.click());
  expect(form.sent).toHaveBeenCalledOnce();
  expect(form.typed).toHaveBeenLastCalledWith(false);
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/m1/lobby/settings", "POST", {
    occurrenceId: "o1",
    capacity: 8,
  });
});

it("polls the lobby while open", async () => {
  h.request.mockResolvedValue(view(true));
  await render(20);
  const before = h.request.mock.calls.length;
  await act(async () => new Promise((r) => setTimeout(r, 90)));
  expect(h.request.mock.calls.length).toBeGreaterThan(before);
});

it("empties the lobby when the server refuses it at the next read", async () => {
  vi.useFakeTimers();
  try {
    h.request.mockResolvedValueOnce(view(true)).mockRejectedValue(new NativeApiError(403, "forbidden", "Denied"));
    await render(5000);
    expect(node.textContent).toContain("Sam (guest)");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(node.textContent).not.toContain("Sam (guest)");
    expect(node.textContent).toContain("This is not available any more.");
  } finally {
    vi.useRealTimers();
  }
});

it("hides decisions on failure and clears just the read error on recovery", async () => {
  vi.useFakeTimers();
  try {
    h.request.mockRejectedValueOnce(new Error("Lobby offline")).mockResolvedValue(view(true));
    await render(5000);
    expect(node.textContent).toContain("Lobby offline");
    expect(node.textContent).not.toContain("Nobody is waiting");
    expect(buttons("Admit")).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(node.textContent).toContain("Waiting (2)");
    expect(node.textContent).not.toContain("Lobby offline");
  } finally {
    vi.useRealTimers();
  }
});
