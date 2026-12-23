// @vitest-environment happy-dom
// T037 on mobile: members manage guest links and see guests labelled.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ request: vi.fn(), share: vi.fn(async () => ({})) }));
vi.mock("react-native", () => ({ Share: { share: h.share } }));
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

import MeetingGuestsSheet from "./MeetingGuestsSheet";

const INVITE = "cmg_" + "cd".repeat(32);
const guests = {
  guests: [
    { id: "g1", occurrenceId: "o1", displayName: "Sam", guest: true, state: "waiting", version: 1 },
    {
      id: "g2",
      occurrenceId: "o1",
      displayName: "Ann",
      guest: true,
      state: "removed",
      endReason: "link_revoked",
      version: 3,
    },
  ],
};
const link = {
  id: "l1",
  occurrenceId: "o1",
  label: "Supplier",
  state: "active",
  maxUses: 1,
  useCount: 0,
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  createdAt: new Date().toISOString(),
};

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  h.request.mockReset();
  h.share.mockClear();
  vi.useRealTimers();
});

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}
function button(name: string) {
  return [...container.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement | undefined;
}

it("shows guests labelled as guests, read-only for a non-organizer", async () => {
  h.request.mockImplementation(async (path: string) => {
    if (path.includes("/guest-links")) throw new Error("not for non-organizers");
    return guests;
  });
  act(() =>
    root.render(
      createElement(MeetingGuestsSheet, {
        company: "co",
        meetingId: "m1",
        occurrenceId: "o1",
        title: "Review",
        canManage: false,
        onClose: () => {},
      }),
    ),
  );
  await flush();
  expect(container.querySelector('[aria-label="Sam, guest, Waiting in the lobby"]')).toBeTruthy();
  expect(container.querySelector('[aria-label="Ann, guest, Link revoked"]')).toBeTruthy();
  expect(container.textContent).toContain("Sam · Guest");
  expect(button("Admit")).toBeUndefined();
  expect(button("Create and share guest link")).toBeUndefined();
});

it("lets the organizer admit, create and share a link once, and revoke", async () => {
  h.request.mockImplementation(async (path: string, method?: string) => {
    if (method === "POST" && path.endsWith("/guest-links"))
      return { link, token: INVITE, url: `https://app.example/#/meet?invite=${INVITE}` };
    if (method === "POST") return { ok: true };
    if (path.includes("/guest-links")) return { links: [link] };
    return guests;
  });
  act(() =>
    root.render(
      createElement(MeetingGuestsSheet, {
        company: "co",
        meetingId: "m1",
        occurrenceId: "o1",
        title: "Review",
        canManage: true,
        onClose: () => {},
      }),
    ),
  );
  await flush();
  act(() => button("Admit")!.click());
  await flush();
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/m1/guests/g1/admit", "POST", { expectedVersion: 1 });
  act(() => button("Create and share guest link")!.click());
  await flush();
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/m1/guest-links", "POST", {
    occurrenceId: "o1",
    maxUses: 1,
  });
  expect(h.share).toHaveBeenCalledWith({ message: `https://app.example/#/meet?invite=${INVITE}` });
  expect(container.textContent).toContain("shown only once");
  act(() => button("Revoke")!.click());
  await flush();
  expect(h.request).toHaveBeenCalledWith("/companies/co/meetings/m1/guest-links/l1/revoke", "POST", {});
  expect(container.textContent).not.toContain("shown only once");
});

it("removes stale share feedback when another host revokes the issued link", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(link.createdAt));
  let current = link;
  h.request.mockImplementation(async (path: string, method?: string) => {
    if (method === "POST") return { link, token: INVITE, url: `https://app.example/#/meet?invite=${INVITE}` };
    return path.includes("/guest-links") ? { links: [current] } : guests;
  });
  await act(async () =>
    root.render(
      createElement(MeetingGuestsSheet, {
        company: "co",
        meetingId: "m1",
        occurrenceId: "o1",
        title: "Review",
        canManage: true,
        onClose: () => {},
      }),
    ),
  );
  await act(async () => button("Create and share guest link")!.click());
  expect(container.textContent).toContain("shown only once");
  current = { ...link, state: "revoked" };
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(container.textContent).not.toContain("shown only once");
});

async function renderGuests(manager = true) {
  await act(async () =>
    root.render(
      createElement(MeetingGuestsSheet, {
        company: "co",
        meetingId: "m1",
        occurrenceId: "o1",
        title: "Review",
        canManage: manager,
        onClose: () => {},
      }),
    ),
  );
}

it.each(["dismissed", "failed"])("reuses the original guest URL after sharing is %s", async (outcome) => {
  if (outcome === "dismissed") h.share.mockResolvedValueOnce({ action: "dismissedAction" });
  else h.share.mockRejectedValueOnce(new Error("Sharing failed"));
  const url = "https://app.example/#/meet?invite=" + INVITE;
  h.request.mockImplementation(async (path: string, method?: string) =>
    method === "POST" ? { link, token: INVITE, url } : path.includes("/guest-links") ? { links: [link] } : guests,
  );
  await renderGuests();
  await act(async () => button("Create and share guest link")!.click());
  expect(container.textContent).toContain(outcome === "dismissed" ? "Sharing cancelled" : "Sharing failed");
  expect(container.textContent).not.toContain("Check your sharing app");
  expect(container.textContent).not.toContain(INVITE);
  await act(async () => button("Show link to copy")!.click());
  expect(container.textContent).toContain(url);
  await act(async () => button("Share again")!.click());
  expect(h.share).toHaveBeenLastCalledWith({ message: url });
  expect(h.request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
  await renderGuests(false);
  expect(container.textContent).not.toContain(INVITE);
});

it("coalesces pending reads and clears resolved errors without a false empty roster", async () => {
  vi.useFakeTimers();
  let reject!: (e: Error) => void;
  h.request
    .mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    )
    .mockResolvedValue(guests);
  await renderGuests(false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(h.request).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("Loading guests");
  expect(container.textContent).not.toContain("No guests yet");
  await act(async () => reject(new Error("Guest offline")));
  expect(container.textContent).toContain("Guest offline");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(container.textContent).toContain("Sam");
  expect(container.textContent).not.toContain("Guest offline");
});

it("empties the guests and the typed label when the server refuses the list, and keeps them when it is down", async () => {
  vi.useFakeTimers();
  h.request.mockImplementation(async (path: string) => (path.includes("/guest-links") ? { links: [link] } : guests));
  await renderGuests();
  expect(form.typed).toHaveBeenLastCalledWith(false);
  const label = container.querySelector<HTMLInputElement>('input[aria-label="Label"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(label, "Client");
    label.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(form.typed).toHaveBeenLastCalledWith(true);
  for (const [status, text] of [[503, "Server answer"], [404, "This is not available any more."]] as const) {
    h.request.mockRejectedValue(Object.assign(new Error("Server answer"), { status }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(container.textContent).toContain(text);
    expect(form.typed).toHaveBeenLastCalledWith(status === 503);
  }
  expect(container.textContent).not.toContain("Sam");
  expect(container.textContent).not.toContain("Supplier");
});

it("says that the guest link form was sent", async () => {
  h.request.mockImplementation(async (path: string, method?: string) =>
    method === "POST" ? { link, token: INVITE, url: `https://app.example/#/meet?invite=${INVITE}` }
      : path.includes("/guest-links") ? { links: [link] } : guests,
  );
  form.sent.mockClear();
  await renderGuests();
  await act(async () => button("1 day")!.click());
  expect(form.typed).toHaveBeenLastCalledWith(true);
  await act(async () => button("Create and share guest link")!.click());
  expect(form.sent).toHaveBeenCalledOnce();
  expect(form.typed).toHaveBeenLastCalledWith(false);
});

it("discards a stale read that finishes after a newer admission", async () => {
  vi.useFakeTimers();
  let finish!: (response: unknown) => void;
  const late = new Promise((resolve) => {
    finish = resolve;
  });
  let reads = 0;
  h.request.mockImplementation(async (path: string, method?: string) => {
    if (method === "POST") return {};
    if (path.includes("/guest-links")) return { links: [] };
    reads++;
    return reads === 1 ? guests : reads === 2 ? late : { guests: [] };
  });
  await renderGuests();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  await act(async () => button("Admit")!.click());
  expect(button("Admit")).toBeUndefined();
  await act(async () => finish(guests));
  expect(button("Admit")).toBeUndefined();
});
