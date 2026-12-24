// @vitest-environment happy-dom
// U-INBOX-03: version, retry key, conflict and the limits of "later". The cases of AttentionInbox.test.tsx moved here.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { keptForms } from "../shell/keepForm";
import { inOneHour, itemForms, laterTime, tomorrowMorning, useInboxItem } from "./useInboxItem";

const env = vi.hoisted(() => ({
  w: { company: "c", policyEpoch: 1 },
  keys: 0,
  request: vi.fn(),
  client: { generation: 1, request: (..._all: unknown[]): unknown => undefined },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));

const zone = "Asia/Kolkata";
const item = {
  id: "a", version: 3, state: "open", actions: ["resolve", "snooze", "unsnooze", "route"], canRoute: true,
  routePeople: [{ id: "v", name: "Vikram", active: true, role: "member" }], snoozedUntil: null,
};
const events = { onDone: vi.fn(), onChanged: vi.fn(), onGone: vi.fn() };
const forms = itemForms("c", "a");

let shown: ReturnType<typeof useInboxItem>;
function Probe() {
  const now = useInboxItem("a", events);
  useLayoutEffect(() => {
    shown = now;
  });
  return null;
}
/** What the test server answers now. */
let load: () => unknown;
let answer: () => unknown;
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST").map(([, , body]) => body);
const refuse = (status: number, message = "The server said no.") => () =>
  Promise.reject(new NativeApiError(status, "code", message));

let root: Root;
const show = () => act(async () => root.render(createElement(Probe)));
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  keptForms.clear();
  env.keys = 0;
  env.client.generation = 1;
  env.client.request = env.request;
  load = () => ({ item });
  answer = () => ({ resultVersion: 4 });
  env.request.mockImplementation(async (path: string, method = "GET") => {
    if (method === "POST" && path === "/companies/c/attention/a/transition") return answer();
    if (path === "/companies/c/attention/a") return load();
    throw new Error(`Nobody answers ${method} ${path}`);
  });
  root = createRoot(document.createElement("div"));
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe("sending", () => {
  const choice = { recipientId: "v", reason: "Please follow up" };

  it("sends the version, a retry key and only what belongs to the action", async () => {
    await act(() => shown.send("route", choice));
    expect(posts()).toEqual([{ expectedVersion: 3, retryKey: "key-1", action: "route", ...choice }]);
    expect(events.onDone).toHaveBeenCalledWith(posts()[0], item);
    await act(() => shown.send("resolve", { reason: "Done by phone" }));
    expect(posts()[1]).toEqual({ expectedVersion: 3, retryKey: "key-2", action: "resolve", reason: "Done by phone" });
  });

  it("sends the same words again with the same key, and other words with a new one", async () => {
    answer = () => Promise.reject(new Error("Network interrupted"));
    await act(() => shown.send("route", choice));
    expect(shown.error).toBe("Network interrupted");
    await act(() => shown.send("route", choice));
    expect(posts()[1]).toEqual(posts()[0]);
    await act(() => shown.send("route", { ...choice, reason: "Another reason" }));
    expect(posts()[2].retryKey).not.toBe(posts()[0].retryKey);
    expect(events.onDone).not.toHaveBeenCalled();
  });

  it("tries a time that was counted from now again with the first time", async () => {
    answer = refuse(0);
    await act(() => shown.send("snooze", { snoozedUntil: "2026-12-31T19:12:34.000Z" }));
    expect(shown.error).toBe("The server did not answer. Check your internet, then try again.");
    answer = () => ({});
    await act(async () => shown.again!());
    expect(posts()[1]).toEqual(posts()[0]);
    expect(events.onDone).toHaveBeenCalledTimes(1);
    expect(shown.again).toBeUndefined();
  });

  it("sends once for two presses", async () => {
    let finish: (value: unknown) => void = () => {};
    answer = () => new Promise((resolve) => (finish = resolve));
    await act(async () => {
      void shown.send("resolve", { reason: "Handled" });
      void shown.send("resolve", { reason: "Handled" });
    });
    expect(posts()).toHaveLength(1);
    expect(shown.sending).toBe(true);
    await act(async () => finish({}));
    expect(events.onDone).toHaveBeenCalledTimes(1);
  });

  it("ignores an answer that belongs to another company", async () => {
    let finish: (value: unknown) => void = () => {};
    answer = () => new Promise((resolve) => (finish = resolve));
    await act(async () => void shown.send("resolve", { reason: "Handled" }));
    env.client.generation++;
    await act(async () => finish({}));
    expect(events.onDone).not.toHaveBeenCalled();
    expect(shown.sending).toBe(false);
  });
});

describe("somebody else was faster", () => {
  it("loads the item again after 409 and says it", async () => {
    answer = refuse(409);
    load = () => ({ item: { ...item, version: 4 } });
    await act(() => shown.send("resolve", { reason: "Handled" }));
    expect(shown.changed).toBe(true);
    expect(shown.item?.version).toBe(4);
    expect(events.onChanged).toHaveBeenCalledTimes(1);
    // The next try is a new choice on the new version
    answer = () => ({});
    await act(() => shown.send("resolve", { reason: "Handled" }));
    expect(posts()[1]).toMatchObject({ expectedVersion: 4, retryKey: "key-2" });
  });

  it("forgets the typed words and closes when the item is gone", async () => {
    keptForms.keep(forms.resolve, "Private words");
    answer = load = refuse(404);
    await act(() => shown.send("resolve", { reason: "Private words" }));
    expect(events.onGone).toHaveBeenCalledTimes(1);
    expect(keptForms.has(forms.resolve)).toBe(false);
  });

  it("stays open with a new list of people when only the person is refused", async () => {
    answer = refuse(403, "This person cannot take it.");
    load = () => ({ item: { ...item, routePeople: [] } });
    await act(() => shown.send("route", { recipientId: "v", reason: "Why" }));
    expect(shown.error).toBe("This person cannot take it.");
    expect(shown.item?.routePeople).toEqual([]);
    expect(events.onGone).not.toHaveBeenCalled();
  });
});

describe("loading and typed words", () => {
  it("can load again after a failure", async () => {
    load = refuse(500);
    await act(async () => shown.reload());
    expect([shown.status, shown.item]).toEqual(["failed", null]);
    load = () => ({ item });
    await act(async () => shown.reload());
    expect(shown.status).toBe("ready");
  });

  it("keeps typed words until they are sent", async () => {
    keptForms.keep(forms.resolve, "Typed before");
    answer = refuse(500);
    await act(() => shown.send("resolve", { reason: "Typed before" }));
    expect(keptForms.read(forms.resolve)).toBe("Typed before");
    answer = () => ({});
    await act(() => shown.send("resolve", { reason: "Typed before" }));
    expect(keptForms.has(forms.resolve)).toBe(false);
  });
});

describe("the time of later", () => {
  const now = new Date("2026-12-24T12:00:00Z"); // 5:30 pm in India

  it("keeps the seconds of one hour, and knows the morning of the company", () => {
    vi.useFakeTimers({ now: new Date("2026-12-31T19:12:34Z") }); // already 1 January in India
    expect(inOneHour()).toBe("2026-12-31T20:12:34.000Z");
    expect(tomorrowMorning(zone)).toBe("2027-01-02T03:30:00.000Z");
  });

  it("takes a time in the next 90 days", () => {
    expect(laterTime({ date: "2026-12-25", time: "09:00" }, zone, now)).toEqual({ at: "2026-12-25T03:30:00.000Z", choices: [] });
    expect(laterTime({ date: "2027-03-24", time: "17:30" }, zone, now).at).toBe("2027-03-24T12:00:00.000Z");
  });

  it("refuses a later one, one that is over, and a missing one", () => {
    expect(laterTime({ date: "2027-03-24", time: "17:35" }, zone, now)).toMatchObject({ at: "", dateError: "Choose a time in the next 90 days." });
    expect(laterTime({ date: "2026-12-24", time: "17:30" }, zone, now)).toMatchObject({ at: "", timeError: "This time is over. Choose a later one." });
    expect(laterTime({ date: "", time: "" }, zone, now)).toMatchObject({ at: "", dateError: "Pick a day.", timeError: "Pick a time." });
  });

  it("asks when the clock is set back or forward", () => {
    const night = { date: "2026-10-25", time: "02:30" };
    const before = new Date("2026-10-20T12:00:00Z");
    const twice = laterTime(night, "Europe/Berlin", before);
    expect(twice).toMatchObject({ at: "", choices: ["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"] });
    expect(laterTime({ ...night, instant: twice.choices[1] }, "Europe/Berlin", before).at).toBe("2026-10-25T01:30:00.000Z");
    const spring = laterTime({ date: "2026-03-29", time: "02:30" }, "Europe/Berlin", new Date("2026-03-20T12:00:00Z"));
    expect(spring).toMatchObject({ at: "", timeError: "This time does not exist on that day. Choose another one." });
  });
});
