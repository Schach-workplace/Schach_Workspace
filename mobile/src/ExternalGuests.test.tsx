// @vitest-environment happy-dom
// T052 on mobile: the external guests of a channel and the composer notice.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  calls: [] as { path: string; method: string; body?: unknown }[],
  list: null as null | Record<string, unknown>,
}));
const url = "https://h/#/external?invite=xgi_x";
vi.mock("./client", () => ({
  client: {
    request: vi.fn(async (path: string, method = "GET", body?: unknown) => {
      state.calls.push({ path, method, body });
      if (!state.list) throw Object.assign(Error("Not found"), { status: 404 });
      if (method === "POST" && path.endsWith("/external-guests"))
        return { guest: { id: "xguest_2", name: "Vera Vendor", organization: "Vendor Ltd", state: "invited" }, url };
      return state.list;
    }),
  },
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, busy }: { title: string; onPress: () => void; busy?: boolean }) =>
    createElement("button", { onClick: onPress, disabled: busy }, title),
}));
import { Share } from "react-native";
import ExternalGuests, { ExternalChannelNotice } from "./ExternalGuests";

let root: Root | null = null;
let host: HTMLElement;
const changed = vi.fn();
const guest = { id: "xguest_1", name: "Vera Vendor", organization: "Vendor Ltd", state: "active", expiresAt: "2027-01-16T00:00:00Z" };

async function mount(node = createElement(ExternalGuests, { company: "c1", conversationId: "chan", onChanged: changed })) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
}
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  state.calls = [];
  state.list = null;
  changed.mockClear();
});
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text);
const press = (text: string) => act(async () => button(text)!.click());
const type = (label: string, value: string) =>
  act(async () => {
    const input = host.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

it("shows nothing while external sharing is off", async () => {
  await mount();
  expect(state.calls).toHaveLength(1);
  expect(host.textContent).toBe("");
});

it("lets a member see the labelled guests but change nothing", async () => {
  state.list = { guests: [guest], canManage: false, canInvite: false, maxDays: 90 };
  await mount();
  expect(host.textContent).toContain("Vera Vendor · External · Vendor Ltd");
  expect(host.querySelectorAll("button")).toHaveLength(0);
});

it("ends access only after a confirmation", async () => {
  state.list = { guests: [guest], canManage: true, canInvite: false, maxDays: 90 };
  await mount();
  await press("End access of Vera Vendor");
  expect(state.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  await press("End access now");
  expect(state.calls.find((c) => c.method === "POST")?.path).toBe(
    "/companies/c1/conversations/chan/external-guests/xguest_1/revoke",
  );
  expect(changed).toHaveBeenCalled();
});

it("invites one named person and hands the link to the admin only", async () => {
  state.list = { guests: [], canManage: true, canInvite: true, maxDays: 90 };
  const share = vi.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
  await mount();
  await type("Name of the external guest", "Vera Vendor");
  await type("Organization of the external guest", "Vendor Ltd");
  await press("7 days");
  await press("Create invitation link");
  expect(state.calls.find((c) => c.method === "POST")?.body).toEqual({
    name: "Vera Vendor",
    organization: "Vendor Ltd",
    expiresInDays: 7,
    history: "from_acceptance",
  });
  expect(host.textContent).toContain(url);
  expect(share).not.toHaveBeenCalled();
  await press("Share link");
  expect(share).toHaveBeenCalledWith({ message: url });
});

it("refuses an unnamed invitation before any request", async () => {
  state.list = { guests: [], canManage: true, canInvite: true, maxDays: 90 };
  await mount();
  await press("Create invitation link");
  expect(host.textContent).toContain("Enter the person's name");
  expect(state.calls.filter((c) => c.method === "POST")).toHaveLength(0);
});

it("warns everyone who posts into a shared channel", async () => {
  await mount(createElement(ExternalChannelNotice));
  expect(host.textContent).toContain("Shared externally");
  expect(host.textContent).toContain("People outside your company can read this channel");
});

it("requires an explicit choice to include earlier channel messages", async () => {
  state.list = { guests: [], canManage: true, canInvite: true, maxDays: 90 };
  await mount(createElement(ExternalGuests, { company: "c1", conversationId: "chan", fullHistoryAllowed: true, onChanged: changed }));
  await type("Name of the external guest", "Vera Vendor");
  await type("Organization of the external guest", "Vendor Ltd");
  await press("Include earlier messages");
  expect(host.textContent).toContain("will also see earlier messages");
  await press("Create invitation link");
  expect(state.calls.find(c => c.method === "POST")?.body).toMatchObject({history:"full"});
  expect(host.textContent).toContain("only messages posted after accepting");
});
