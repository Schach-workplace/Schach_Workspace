// @vitest-environment happy-dom
// Connect 2.0 T025.04 on mobile: the last-seen choice (off by default, reciprocal).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  calls: [] as { path: string; method: string; body?: unknown }[],
  shared: false as boolean,
  available: true,
  failure: null as null | Error,
}));
vi.mock("./client", () => ({
  client: {
    request: vi.fn(async (path: string, method = "GET", body?: unknown) => {
      state.calls.push({ path, method, body });
      if (state.failure) throw state.failure;
      if (!state.available) throw Object.assign(Error("Not found"), { status: 404 });
      if (method === "PATCH") state.shared = (body as { shareLastSeen: boolean }).shareLastSeen;
      return { shareLastSeen: state.shared };
    }),
  },
}));

vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, busy }: { title: string; onPress: () => void; busy?: boolean }) =>
    createElement("button", { onClick: onPress, disabled: busy }, title),
}));

import LastSeenSettings from "./LastSeenSettings";

let root: Root | null = null;
let host: HTMLElement;

async function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(createElement(LastSeenSettings, { company: "c1" }));
  });
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  state.calls = [];
  state.shared = false;
  state.available = true;
  state.failure = null;
});

const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text);

it("is off by default, explains reciprocity, and turns sharing on and off", async () => {
  await mount();
  expect(state.calls[0]).toEqual({ path: "/companies/c1/connect/v2/presence/preference", method: "GET", body: undefined });
  expect(host.textContent).toContain("you do not see when others were");
  await act(async () => button("Share last seen")!.click());
  expect(state.calls.at(-1)).toEqual({
    path: "/companies/c1/connect/v2/presence/preference",
    method: "PATCH",
    body: { shareLastSeen: true },
  });
  expect(host.textContent).toContain("who also share theirs can see when you were last online");
  await act(async () => button("Stop sharing last seen")!.click());
  expect(state.calls.at(-1)?.body).toEqual({ shareLastSeen: false });
  expect(button("Share last seen")).toBeDefined();
});

it("is not offered by a server without the preference (404)", async () => {
  state.available = false;
  await mount();
  expect(host.textContent).toBe("");
});

it("shows a failed read (not 404) with a retry instead of hiding the setting", async () => {
  state.failure = Object.assign(Error("Service unavailable"), { status: 503 });
  await mount();
  expect(host.textContent).toContain("Your last-seen setting could not be loaded.");
  expect(button("Share last seen")).toBeUndefined();
  state.failure = null;
  await act(async () => button("Try again")!.click());
  expect(state.calls.filter((c) => c.method === "GET")).toHaveLength(2);
  expect(button("Share last seen")).toBeDefined();
  expect(host.textContent).not.toContain("could not be loaded");
});

it("treats a network failure without a status as failed, not missing", async () => {
  state.failure = new TypeError("Network request failed");
  await mount();
  expect(host.textContent).toContain("Your last-seen setting could not be loaded.");
  expect(button("Try again")).toBeDefined();
});
