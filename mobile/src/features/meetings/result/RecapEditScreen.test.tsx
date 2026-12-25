// @vitest-environment happy-dom
// M9-T15.4 (G-MEET-C29): choose lines, check the draft of the AI, a step needs a person, approve after a yes, discard.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { recapApprovedAnswer, recapDraftAnswer, recapSourcesAnswer } from "../../../../../shared/communication/meetingRecap.cases";
import { RECAP_POLL_MS } from "../../../../../shared/communication/meetingRecap";
import { NativeApiError } from "../../../client";
import { RecapEditScreen } from "./RecapEditScreen";

const env = vi.hoisted(() => ({ w: {} as any, say: vi.fn(), back: vi.fn(), ask: vi.fn(), typed: [] as boolean[] }));
vi.mock("expo-router", () => ({ router: { back: env.back, canGoBack: () => true, replace: vi.fn() } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("../../../client", () => ({
  client: { requestRecap: env.ask },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed.push(typed);
    return () => {};
  },
}));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ title, strip, children }: any) => createElement("main", {}, createElement("h1", {}, title), strip, children),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const BASE = "/companies/c/calls/one/recaps";
const ONE = `${BASE}/rcp_1`;
const SOURCES = "GET /companies/c/calls/one/recap-sources";
let answers: Record<string, unknown>;
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.typed = [];
  env.w = {
    company: "c",
    foreground: true,
    work: {
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [{ id: "me", name: "Rohan Mehta" }, { id: "asha", name: "Asha Rao" }, { id: "out", name: "Was not there" }],
      departments: [{ id: "eng", name: "Engineering" }],
    },
  };
  answers = { [`GET ${BASE}`]: { recaps: [] }, [SOURCES]: recapSourcesAnswer(), [`GET ${ONE}`]: recapDraftAnswer() };
  env.ask.mockImplementation(async (path: string, method = "GET") => {
    const answer = answers[`${method} ${path}`];
    if (answer instanceof Error) throw answer;
    if (answer === undefined) throw new NativeApiError(500, "", `No answer for ${method} ${path}`);
    return structuredClone(answer);
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const settle = (step: () => void = () => {}, ms = 500) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(ms);
  });
const show = (recapId?: string) => settle(() => root.render(<RecapEditScreen call="one" recapId={recapId} />));
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label], button, [role=button]")].filter((one) =>
    (one.getAttribute("aria-label") ?? one.textContent ?? "").startsWith(label),
  );
const press = (label: string, index = -1) =>
  settle(() => {
    const button = all(label).at(index);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.textContent}`);
    button.click();
  });
const tap = (id: string) => settle(() => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());
const posts = (path: string) =>
  env.ask.mock.calls.filter(([one, method]) => method === "POST" && one === path).map(([, , body]) => body);

it("needs a line, tries again after a failure, and waits for the draft", async () => {
  await show();
  expect(host.textContent).toContain("Processed by the local model.");
  expect(host.textContent).not.toContain("withheld words");
  await tap("recap-draft");
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "missing", title: "Choose at least one line" }));
  expect(posts(BASE)).toHaveLength(0);

  await tap("recap-choose-all");
  expect(host.textContent).toContain("2 of 200 lines chosen");
  expect(env.typed).toContain(true);
  answers[`POST ${BASE}`] = new NativeApiError(503, "", "The server is busy.");
  await tap("recap-draft");
  expect(host.textContent).toContain("The server is busy.");
  answers[`POST ${BASE}`] = { recap: { id: "rcp_1", state: "generating", mine: true } };
  await tap("recap-draft");
  expect(posts(BASE).map((body) => body.retryKey)).toEqual(["key", "key"]);
  expect(host.textContent).toContain("You can close this page");
  await settle(() => {}, RECAP_POLL_MS);
  expect(host.textContent).toContain("Written by AI, check every line.");
  expect(host.textContent).toContain("1:05 Asha: Text s1");
});

it("starts again after a draft that failed", async () => {
  answers[`GET ${ONE}`] = { recap: { id: "rcp_1", state: "failed", mine: true, reasonCode: "invalid_output" } };
  await show("rcp_1");
  expect(host.textContent).toContain("did not return a usable draft");
  await tap("recap-again");
  expect(host.textContent).toContain("Choose the parts");
});

it("refuses a step without a person, and approves only after a yes", async () => {
  await show("rcp_1");
  await tap("recap-approve");
  expect(env.say).toHaveBeenCalledWith({ kind: "missing", title: "Choose who does step 1" });
  expect(posts(`${ONE}/preview`)).toHaveLength(0);

  await press("Remove step 2");
  await press("Who, required");
  expect(host.textContent).not.toContain("Was not there"); // only people who took part
  await press("Asha Rao");
  await press("People");
  await press("Asha Rao");
  await press("Done");
  answers[`POST ${ONE}/preview`] = { reviewHash: "hash", blockedUserIds: [] };
  answers[`POST ${ONE}/approve`] = recapApprovedAnswer();
  await tap("recap-approve");
  expect(host.textContent).toContain("Asha Rao can read it then. No task is made yet.");
  expect(posts(`${ONE}/approve`)).toHaveLength(0);
  await press("Approve recap");
  expect(posts(`${ONE}/approve`)[0]).toMatchObject({
    approved: true,
    recipientIds: ["asha"],
    items: [{ title: "Send the plan", ownerId: "asha", priority: "medium" }],
  });
  expect(env.back).toHaveBeenCalledOnce();
});

it("names people who did not take part", async () => {
  await show("rcp_1");
  await press("Remove step 2");
  await press("Remove step 1");
  answers[`POST ${ONE}/preview`] = { reviewHash: "", blockedUserIds: ["asha"] };
  await tap("recap-approve");
  expect(host.textContent).toContain("Asha Rao did not take part");
  expect(host.textContent).not.toContain("Approve this recap?");
});

it("adds a step only with the line that it comes from", async () => {
  await show("rcp_1");
  await tap("recap-add-step");
  await tap("recap-add-step-confirm");
  expect(host.textContent).toContain("Choose at least one line.");
  await press("1:05 Asha: Text s1");
  await tap("recap-add-step-confirm");
  expect(host.textContent).toContain("Step 3");
});

it("discards after a question", async () => {
  answers[`POST ${ONE}/discard`] = {};
  await show("rcp_1");
  await tap("recap-discard");
  expect(posts(`${ONE}/discard`)).toHaveLength(0);
  await press("Discard draft");
  expect(posts(`${ONE}/discard`)).toHaveLength(1);
  expect(env.back).toHaveBeenCalledOnce();
});

it("does not let in a person without the right, and keeps no words after a refusal", async () => {
  answers[SOURCES] = recapSourcesAnswer({ canCreate: false });
  await show();
  expect(host.textContent).toContain("You cannot write a recap here");
  expect(host.querySelector('[data-testid="recap-draft"]')).toBe(null);
  await act(async () => root.unmount());
  root = createRoot(host);
  answers[SOURCES] = new NativeApiError(403, "forbidden", "No");
  await show("rcp_1");
  expect(host.textContent).toContain("This is not available any more.");
  expect(host.textContent).not.toContain("Text s1");
});
