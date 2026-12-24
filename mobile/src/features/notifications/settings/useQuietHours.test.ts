// @vitest-environment happy-dom
// U-NOTIF-11: each mistake has its text, the quiet time goes to both places, and a conflict shows the new values.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultAttentionPreference, type AttentionPreference } from "../../../../../shared/attention/types";
import { quietBody, quietDraft, quietProblem, useQuietHours, type QuietDraft } from "./useQuietHours";

const env = vi.hoisted(() => ({
  w: { company: "a", device: "phone", foreground: true, work: { company: { timezone: "Asia/Dubai" } } },
  request: vi.fn<(path: string, method?: string, body?: unknown) => Promise<unknown>>(),
  say: vi.fn(),
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../../../notifications", () => ({ loadNotificationCenter: vi.fn(), setDnd: vi.fn() }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));

const ACCOUNT = "/companies/a/attention/preferences";
const PHONE = "/companies/a/devices/phone/preferences";
const server = {
  account: defaultAttentionPreference(),
  phone: { quietStart: "", quietEnd: "" } as { quietStart: string; quietEnd: string },
};
const refused = (status: number, code = "") => Object.assign(new Error("Refused"), { status, code });
const sent = (path: string) => env.request.mock.calls.filter(([one, method]) => one === path && method && method !== "GET");

type Page = ReturnType<typeof useQuietHours>;
const seen: { page?: Page } = {};
const report = (page: Page) => void (seen.page = page);
function Probe() {
  report(useQuietHours(() => true));
  return null;
}
const page = () => {
  if (!seen.page) throw new Error("Not shown");
  return seen.page;
};
let root: Root;
const show = () => act(async () => root.render(createElement(Probe)));
const change = (patch: Partial<QuietDraft>) => act(async () => page().set(patch));
const save = () => act(async () => void (await page().save()));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  env.w.device = "phone";
  server.account = defaultAttentionPreference();
  server.phone = { quietStart: "", quietEnd: "" };
  env.request.mockImplementation(async (path, method = "GET", body) => {
    if (path === ACCOUNT) {
      if (method === "PATCH") {
        const next = body as AttentionPreference;
        server.account = { ...next, version: next.version + 1 };
      }
      return { preferences: server.account };
    }
    if (method === "POST") server.phone = body as typeof server.phone;
    return server.phone;
  });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  seen.page = undefined;
});

it("has a text for each mistake", () => {
  const good: QuietDraft = {
    ...quietDraft(defaultAttentionPreference()),
    quiet: true, working: true, days: [1], escalate: true, after: 60, who: "b",
  };
  const note = (patch: Partial<QuietDraft>) => quietProblem({ ...good, ...patch }, ["b"])?.note;
  expect(note({})).toBeUndefined();
  expect(note({ quietEnd: "22:00" })).toBe("The two quiet times are the same");
  expect(note({ days: [] })).toBe("One day is missing");
  expect(note({ workingEnd: "09:00" })).toBe("The two working times are the same");
  expect(note({ after: 0 })).toBe("The waiting time is missing");
  for (const hours of ["", "0", "2161"]) expect(note({ hours })).toBe("The number of hours is missing");
  expect(note({ hours: "2160" })).toBeUndefined();
  expect(note({ who: "" })).toBe("The person is missing");
  expect(note({ who: "gone" })).toBe("Choose another person");
  // A part that is off has no mistakes
  expect(note({ quiet: false, quietEnd: "22:00", working: false, days: [], escalate: false, who: "" })).toBeUndefined();
});

it("keeps an unusual time, and counts hours in minutes", () => {
  const saved = { ...defaultAttentionPreference(), escalationEnabled: true, escalationAfterMinutes: 95, escalationUserId: "b" };
  expect(quietBody(quietDraft(saved), saved)).toEqual(saved);
  expect(quietBody({ ...quietDraft(saved), hours: "6" }, saved).escalationAfterMinutes).toBe(360);
});

it("saves the quiet time for the account and for this phone", async () => {
  await show();
  expect(page().dirty).toBe(false);
  await change({ quiet: true });
  expect(page().dirty).toBe(true);
  await save();
  expect(sent(ACCOUNT)[0][2]).toMatchObject({ version: 1, quietStart: "22:00", quietEnd: "07:00" });
  expect(sent(PHONE)[0][2]).toEqual({ timezone: "Asia/Dubai", quietStart: "22:00", quietEnd: "07:00" });
  expect(page()).toMatchObject({ dirty: false, behind: false });
  expect(env.say.mock.calls.at(-1)?.[0]).toMatchObject({ kind: "done" });
});

it("says it when only the phone failed, and sends only that again", async () => {
  await show();
  await change({ quiet: true });
  const answer = env.request.getMockImplementation();
  env.request.mockImplementation(async (path, method, body) => {
    if (path === PHONE && method === "POST") throw refused(500);
    return answer?.(path, method, body);
  });
  await save();
  const [message] = env.say.mock.calls[0];
  expect(message).toMatchObject({ kind: "failed", title: "This phone has the old quiet time" });
  expect(page().behind).toBe(true);
  if (answer) env.request.mockImplementation(answer);
  await act(async () => message.action.onPress());
  expect(sent(ACCOUNT)).toHaveLength(1);
  expect(server.phone).toMatchObject({ quietStart: "22:00", quietEnd: "07:00" });
  expect(page().behind).toBe(false);
});

it("shows the quiet time that only the phone has, and brings both together", async () => {
  server.phone = { quietStart: "21:00", quietEnd: "06:00" };
  await show();
  expect(page()).toMatchObject({ dirty: false, behind: true, draft: { quiet: true, quietStart: "21:00" } });
  await save();
  expect(server.account).toMatchObject({ quietStart: "21:00", quietEnd: "06:00" });
  expect(page().behind).toBe(false);
});

it("reads the new values after a conflict", async () => {
  await show();
  await change({ quiet: true });
  server.account = { ...defaultAttentionPreference(), version: 5, quietStart: "20:00", quietEnd: "05:00" };
  env.request.mockRejectedValueOnce(refused(409, "version_conflict"));
  await save();
  expect(env.say.mock.calls[0][0]).toMatchObject({ kind: "info", title: "Changed on another device" });
  expect(page().draft).toMatchObject({ quiet: true, quietStart: "20:00", quietEnd: "05:00" });
  expect(sent(PHONE)).toEqual([]);
});

it("keeps what was typed when saving fails", async () => {
  await show();
  await change({ quiet: true, quietStart: "23:00" });
  env.request.mockRejectedValueOnce(refused(0));
  await save();
  expect(page().draft).toMatchObject({ quietStart: "23:00" });
  expect(page().dirty).toBe(true);
  await act(async () => env.say.mock.calls[0][0].action.onPress());
  expect(server.account.quietStart).toBe("23:00");
});
