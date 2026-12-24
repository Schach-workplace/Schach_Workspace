// @vitest-environment happy-dom
// U-NOTIF-10: one switch saves one field and goes back when that fails; the pause counts for all companies.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pauseView, useNotifySettings } from "./useNotifySettings";

const A = { id: "a", name: "Acme" };
const B = { id: "b", name: "Beta" };
const quiet = { enabled: false, active: false };
const env = vi.hoisted(() => ({
  w: {
    company: "a",
    device: "phone",
    foreground: true,
    session: { user: { id: "u" }, companies: [] as { id: string; name: string }[] },
  },
  request: vi.fn<(path: string, method?: string, body?: unknown) => Promise<unknown>>(),
  center: vi.fn<(company: string) => Promise<unknown>>(),
  setDnd: vi.fn<(company: string, enabled: boolean, until?: string) => Promise<unknown>>(),
  live: vi.fn(),
  say: vi.fn(),
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../../../notifications", () => ({ loadNotificationCenter: env.center, setDnd: env.setDnd }));
vi.mock("../../../realtime", () => ({ setRealtimeDnd: env.live }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));

type Page = ReturnType<typeof useNotifySettings>;
const seen: { page?: Page } = {};
const report = (page: Page) => void (seen.page = page);
function Probe() {
  report(useNotifySettings(() => true));
  return null;
}
const page = () => {
  if (!seen.page) throw new Error("Not shown");
  return seen.page;
};
const refused = (status: number, message: string) => Object.assign(new Error(message), { status });
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");

let root: Root;
const show = () => act(async () => root.render(createElement(Probe)));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  env.w.company = "a";
  env.w.device = "phone";
  env.w.session.companies = [A, B];
  env.request.mockImplementation(async (_path, method = "GET") =>
    method === "GET"
      ? { muted: false, mentionsOnly: false, calls: true, mentions: true, quietStart: "", quietEnd: "" }
      : { ok: true },
  );
  env.center.mockResolvedValue({ dnd: quiet });
  env.setDnd.mockImplementation(async (_company, enabled, until) => ({ enabled, active: enabled, until }));
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  seen.page = undefined;
});

it("sends only the field that changed", async () => {
  await show();
  await act(async () => page().change("mentions", false));
  expect(posts()).toEqual([["/companies/a/devices/phone/preferences", "POST", { mentions: false }]]);
  expect(page().settings?.mentions).toBe(false);
  expect(env.say).not.toHaveBeenCalled();
});

it("shows only what the server knows", async () => {
  await show();
  expect(page().settings?.work).toBeUndefined();
  expect(page().settings?.calls).toBe(true);
});

it("puts the switch back when saving fails, and Try again saves it", async () => {
  await show();
  env.request.mockRejectedValueOnce(refused(500, "The server has a problem"));
  await act(async () => page().change("mentions", false));
  expect(page().settings?.mentions).toBe(true);
  const [message] = env.say.mock.calls[0];
  expect(message).toMatchObject({ kind: "failed", title: "Your change was not saved", action: { label: "Try again" } });
  await act(async () => message.action.onPress());
  expect(page().settings?.mentions).toBe(false);
});

it("does not send a second time while the first is on its way", async () => {
  await show();
  await act(async () => {
    page().change("calls", false);
    page().change("calls", false);
  });
  expect(posts()).toHaveLength(1);
});

it("pauses every company and names the one that failed", async () => {
  await show();
  env.setDnd.mockImplementation(async (company, enabled, until) => {
    if (company === "b") throw refused(500, "Busy");
    return { enabled, active: enabled, until };
  });
  await act(async () => page().setPause("1"));
  expect(env.setDnd.mock.calls.map(([company]) => company)).toEqual(["a", "b"]);
  expect(page().pause).toMatchObject({ choice: "1", only: ["Acme"] });
  expect(env.live).toHaveBeenCalledWith("a", true);
  const [message] = env.say.mock.calls[0];
  expect(message.title).toBe("Not paused in Beta");

  env.setDnd.mockClear();
  env.setDnd.mockImplementation(async (_company, enabled, until) => ({ enabled, active: enabled, until }));
  await act(async () => message.action.onPress());
  expect(env.setDnd.mock.calls.map(([company]) => company)).toEqual(["b"]);
  expect(page().pause).toMatchObject({ choice: "1", only: [] });
});

it("still opens with a server that cannot give the settings back", async () => {
  env.request.mockRejectedValue(refused(405, "Method not allowed"));
  await show();
  expect(page().status).toBe("ready");
  expect(page().settings).toBeNull();
});

it("says that reading failed, and never shows made-up values", async () => {
  env.request.mockRejectedValue(refused(0, "No connection"));
  await show();
  expect(page().status).toBe("failed");
  expect(page().settings).toBeUndefined();
});

it("knows the pause from before", () => {
  const until = "2026-12-24T11:50:00Z";
  const on = { enabled: true, active: true, until };
  expect(pauseView([{ ...A, dnd: quiet }], "a").choice).toBe("off");
  expect(pauseView([{ ...A, dnd: { enabled: true, active: true } }], "a").choice).toBe("open");
  expect(pauseView([{ ...A, dnd: on }], "a")).toEqual({ choice: "other", until, only: [] });
  expect(pauseView([{ ...A, dnd: on }], "a", { until, choice: "8" }).choice).toBe("8");
});
