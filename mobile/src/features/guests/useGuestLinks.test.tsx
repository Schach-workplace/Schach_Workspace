// @vitest-environment happy-dom
// U-GUEST-03: why a link cannot be made, and the end that the server really gave it. The other cases come from
// MeetingGuestsSheet.test.tsx.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { clearAllDrafts } from "../../../../shared/communication/drafts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { shareAddress, useGuestLinks } from "./useGuestLinks";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  share: vi.fn(),
  openURL: vi.fn(),
  typed: vi.fn(),
  sent: vi.fn(),
  platform: { OS: "android" },
}));
vi.mock("react-native", () => ({
  Linking: { openURL: env.openURL },
  Platform: env.platform,
  Share: { share: env.share },
}));
vi.mock("../../client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { NativeApiError, client: { request: env.request } };
});
vi.mock("../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed(typed);
    return env.sent;
  },
}));

const NOW = Date.parse("2026-12-24T10:00:00Z");
const INVITE = "cmg_" + "cd".repeat(32);
const address = `https://app.example/#/meet?invite=${INVITE}`;
const link = {
  id: "l1", occurrenceId: "o1", label: "Supplier", state: "active", maxUses: 1, useCount: 0,
  expiresAt: "2026-12-24T11:00:00Z", createdAt: "2026-12-24T10:00:00Z",
};
const sam = { id: "g1", occurrenceId: "o1", displayName: "Sam", guest: true, state: "waiting", version: 1 };
const links = "/companies/co/meetings/m1/guest-links";

let answers: { guests: unknown; links: unknown; post: (path: string) => unknown };
let root: Root;
let latest: ReturnType<typeof useGuestLinks>;
function Probe({ withLinks, reconnecting }: { withLinks: boolean; reconnecting: boolean }) {
  const value = useGuestLinks({ company: "co", meetingId: "m1", occurrenceId: "o1", withLinks, reconnecting });
  useLayoutEffect(() => {
    latest = value;
  });
  return null;
}
const mount = (withLinks = true, reconnecting = false) =>
  act(async () => root.render(createElement(Probe, { withLinks, reconnecting })));
const later = (ms = 5000) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: NOW });
  vi.resetAllMocks();
  env.platform.OS = "android";
  answers = {
    guests: { guests: [sam] },
    links: { links: [link] },
    post: (path) => (path === links ? { link, token: INVITE, url: address } : {}),
  };
  env.request.mockImplementation(async (path: string, method?: string) =>
    method === "POST" ? answers.post(path) : path.includes("/guest-links") ? answers.links : answers.guests);
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearAllDrafts();
  vi.useRealTimers();
});

it("loads earlier link pages and keeps the current link available", async () => {
  answers.links = { links: [link], nextHistoryCursor: "older" };
  const usual = env.request.getMockImplementation()!;
  env.request.mockImplementation(async (path: string, method?: string) =>
    path.includes("historyCursor=older")
      ? { links: [{ ...link, id: "l2", label: "Earlier supplier", state: "revoked" }], nextHistoryCursor: "" }
      : usual(path, method));
  await mount();
  expect(latest.hasEarlierLinks).toBe(true);
  await act(async () => { await latest.loadEarlierLinks(); });
  expect(latest.links.map((row) => row.id)).toEqual(["l1", "l2"]);
  expect(latest.hasEarlierLinks).toBe(false);
  expect(latest.issued).toBeNull();
});

it("does not ask for links without the right to them", async () => {
  await mount(false);
  expect(latest.guests).toHaveLength(1);
  expect(env.request.mock.calls.some(([path]) => path.includes("/guest-links"))).toBe(false);
});

it("sends what was chosen, and shows the end that the server gave the link", async () => {
  await mount();
  answers.links = { links: [{ ...link, expiresAt: "2026-12-24T10:30:00Z" }] };
  await act(async () => {
    latest.setUses(5);
    latest.setEnd(60);
    latest.setLabel(" Client ");
  });
  expect(env.typed).toHaveBeenLastCalledWith(true);
  await act(async () => void (await latest.issue()));
  expect(posts()).toEqual([[links, "POST", { occurrenceId: "o1", maxUses: 5, expiresInMinutes: 60, label: "Client" }]]);
  expect(latest.issued).toMatchObject({ url: address, given: false, link: { expiresAt: "2026-12-24T10:30:00Z" } });
  expect(latest.label).toBe("");
  expect(env.sent).toHaveBeenCalledOnce();
  await act(async () => latest.markGiven());
  expect(latest.issued?.given).toBe(true);
});

it.each([
  [403, "guests_off", "Guests are switched off for this company."],
  [409, "too_many_guest_links", "This meeting already has 20 open links. Stop one first."],
])("says why there is no link: %s %s", async (status, code, words) => {
  answers.post = () => {
    throw new NativeApiError(status, code, "English of the server");
  };
  await mount();
  await act(async () => void (await latest.issue()));
  expect(latest.problem).toBe(words);
  expect(latest.issued).toBeNull();
  // The list was not refused, so it stays
  expect(latest.links).toHaveLength(1);
});

it("refuses a long name before sending", async () => {
  await mount();
  await act(async () => latest.setLabel("a".repeat(81)));
  expect(latest.labelProblem).not.toBe("");
  await act(async () => expect(await latest.issue()).toBe(false));
  expect(posts()).toEqual([]);
});

it("forgets the address when somebody else stops the link, when it ends, and when it is stopped here", async () => {
  await mount();
  const issue = () => act(async () => void (await latest.issue()));
  await issue();
  expect(latest.issued).not.toBeNull();
  answers.links = { links: [{ ...link, state: "revoked" }] };
  await later();
  expect(latest.issued).toBeNull();

  answers.links = { links: [link] };
  await issue();
  await act(async () => void (await latest.stop("l1")));
  expect(posts().at(-1)).toEqual([`${links}/l1/revoke`, "POST", {}]);
  expect(latest.issued).toBeNull();

  await issue();
  env.request.mockImplementation(() => new Promise(() => {})); // no news from the server
  await later(60 * 60_000);
  expect(latest.issued).toBeNull();
});

it("admits and removes with the version that was seen and a request deadline", async () => {
  await mount();
  const [guest] = latest.guests;
  await act(async () => void (await Promise.all([latest.admit(guest), latest.admit(guest)])));
  await act(async () => void (await latest.remove(guest)));
  expect(posts()).toEqual([
    ["/companies/co/meetings/m1/guests/g1/admit", "POST", { expectedVersion: 1 }, expect.anything()],
    ["/companies/co/meetings/m1/guests/g1/remove", "POST", { expectedVersion: 1 }, expect.anything()],
  ]);
});

it("changes nothing while the access is checked", async () => {
  await mount(true, true);
  expect(latest.ready).toBe(false);
  await act(async () => void (await latest.issue()));
  expect(posts()).toEqual([]);
});

it("keeps the guests when the server is down, and empties everything when it refuses", async () => {
  await mount();
  await act(async () => latest.setLabel("Client"));
  await act(async () => void env.request.mockRejectedValue(Object.assign(new Error("Server answer"), { status: 503 })));
  await later();
  expect(latest).toMatchObject({ ready: false, denied: false, readProblem: "Server answer", label: "Client" });
  expect(latest.guests).toHaveLength(1);
  env.request.mockRejectedValue(Object.assign(new Error("Server answer"), { status: 404 }));
  await later();
  expect(latest).toMatchObject({ denied: true, guests: [], links: [], label: "", issued: null });
  expect(latest.readProblem).toBe("This is not available any more.");
});

it("discards a read that finishes after a newer change", async () => {
  await mount();
  let finish!: (value: unknown) => void;
  answers.guests = new Promise((resolve) => {
    finish = resolve;
  });
  await later();
  const [guest] = latest.guests;
  answers.guests = { guests: [] };
  await act(async () => void (await latest.admit(guest)));
  expect(latest.guests).toEqual([]);
  await act(async () => finish({ guests: [sam] }));
  expect(latest.guests).toEqual([]);
});

it("adds earlier guests under the ones that are here", async () => {
  answers.guests = { guests: [sam], nextHistoryCursor: "older" };
  await mount();
  const first = answers.guests;
  answers.guests = { guests: [{ ...sam, id: "g0", displayName: "Ann", state: "left" }] };
  let once = true;
  env.request.mockImplementation(async (path: string) => {
    if (path.includes("historyCursor=older") && once) {
      once = false;
      return answers.guests;
    }
    return path.includes("/guest-links") ? answers.links : first;
  });
  await act(async () => void (await latest.loadEarlier!()));
  expect(latest.guests.map(({ displayName }) => displayName)).toEqual(["Sam", "Ann"]);
  expect(latest.loadEarlier).toBeNull();
});

it("approves while earlier guests load, and says when those did not come", async () => {
  answers.guests = { guests: [sam], nextHistoryCursor: "older" };
  await mount();
  let refuse!: (reason: unknown) => void;
  const usual = env.request.getMockImplementation()!;
  env.request.mockImplementation((path: string, method?: string) =>
    path.includes("historyCursor=older") ? new Promise((_, no) => (refuse = no)) : usual(path, method));
  // The list asks by itself, so nobody waits for it
  act(() => void latest.loadEarlier!());
  expect(latest).toMatchObject({ earlierBusy: true, busy: "" });
  await act(async () => expect(await latest.admit(latest.guests[0])).toBe(true));
  expect(posts()).toHaveLength(1);
  await act(async () => refuse(new Error("")));
  expect(latest).toMatchObject({ earlierBusy: false, earlierProblem: "The guests did not load. Try again.", problem: "" });
  expect(latest.loadEarlier).not.toBeNull();
});

it("opens the app that was chosen, and the list of the phone when it is not there", async () => {
  env.openURL.mockResolvedValue(undefined);
  expect(await shareAddress("message", address, "Review")).toBe(true);
  expect(env.openURL).toHaveBeenLastCalledWith(`sms:?body=${encodeURIComponent(address)}`);
  env.platform.OS = "ios";
  await shareAddress("message", address, "Review");
  expect(env.openURL).toHaveBeenLastCalledWith(`sms:&body=${encodeURIComponent(address)}`);
  await shareAddress("email", address, "Review & plan");
  expect(env.openURL).toHaveBeenLastCalledWith(`mailto:?subject=Review%20%26%20plan&body=${encodeURIComponent(address)}`);
  expect(env.share).not.toHaveBeenCalled();

  env.openURL.mockRejectedValue(new Error("no app"));
  env.share.mockResolvedValue({ action: "sharedAction" });
  expect(await shareAddress("email", address, "Review")).toBe(true);
  expect(env.share).toHaveBeenLastCalledWith({ message: address });
  env.share.mockResolvedValue({ action: "dismissedAction" });
  expect(await shareAddress("other", address, "Review")).toBe(false);
});
