// @vitest-environment happy-dom
// Connect 2.0 T025.04 on mobile: the last-seen choice (off by default, reciprocal).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  calls: [] as { path: string; method: string; body?: unknown }[],
  shared: false as boolean,
  available: true,
}));
vi.mock("./client", () => ({
  client: {
    request: vi.fn(async (path: string, method = "GET", body?: unknown) => {
      state.calls.push({ path, method, body });
      if (!state.available) throw Error("Not found");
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

it("is not offered by a server without the preference", async () => {
  state.available = false;
  await mount();
  expect(host.textContent).toBe("");
});
