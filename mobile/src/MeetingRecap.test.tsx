// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MeetingRecap from "./MeetingRecap";
import { CallLine } from "./features/chat/parts/CallLine";
import type { ChatCall } from "./features/chat/parts/chatEntries";
import { recapApprovedAnswer, recapDraftAnswer, recapExistingTaskAnswer, recapSourcesAnswer } from "../../shared/communication/meetingRecap.cases";

const env = vi.hoisted(() => ({ requestRecap: vi.fn() }));
vi.mock("./client", () => ({ client: { requestRecap: env.requestRecap } }));
const form = vi.hoisted(() => ({ typed: vi.fn(), sent: vi.fn() }));
vi.mock("./features/shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    form.typed(typed);
    return form.sent;
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "stable-key" }));
vi.mock("./ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    company: "c",
    foreground: true,
    work: { people: [{ id: "me", name: "Founder", active: true, role: "founder" }, { id: "asha", name: "Asha", active: true, role: "member" }] },
  }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Sheet: ({ title, children }: any) => createElement("section", { "aria-label": title }, children),
  Action: ({ title, accessibilityLabel, disabled, onPress }: any) =>
    createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel }, title),
}));
vi.mock("./PersonPicker", () => ({
  default: ({ label, people, value, onChange }: any) =>
    createElement("button", { "aria-label": label, "data-value": value, onClick: () => onChange(people.find((p: any) => p.id === "asha")?.id ?? "") }, "pick"),
}));

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  env.requestRecap.mockReset();
  form.typed.mockReset();
  form.sent.mockReset();
});

const named = (name: string) =>
  [...host.querySelectorAll<HTMLElement>("button,[role=button],[role=checkbox]")].find(
    (b) => b.getAttribute("aria-label") === name || b.textContent === name,
  );
const press = (name: string) =>
  act(async () => {
    const target = named(name);
    if (!target) throw new Error(`no "${name}" in: ${host.textContent}`);
    target.click();
  });

function server(routes: Record<string, unknown>) {
  const writes: { path: string; body: any }[] = [];
  env.requestRecap.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    const key = `${method} ${path.replace("/companies/c/calls/call", "")}`;
    if (method === "POST") writes.push({ path: key, body });
    const answer = key in routes ? routes[key] : Object.assign(new Error("Not found"), { status: 404 });
    const value = typeof answer === "function" ? answer(body) : answer;
    if (value instanceof Error) throw value;
    return value;
  });
  return writes;
}
const mount = () => act(async () => root.render(<MeetingRecap call="call" onClose={() => {}} />));

it("drafts, requires an owner, previews, approves, then creates one confirmed task", async () => {
  let current: unknown = recapDraftAnswer();
  const writes = server({
    "GET /recaps": { recaps: [] },
    "GET /recap-sources": recapSourcesAnswer(),
    "POST /recaps": () => current,
    "GET /recaps/rcp_1": () => current,
    "POST /recaps/rcp_1/preview": { reviewHash: "hash", blockedUserIds: [] },
    "POST /recaps/rcp_1/approve": () => (current = recapApprovedAnswer()),
    "POST /recaps/rcp_1/items/rci_1/task-preview": { outcome: "created", reviewHash: "task-hash", audienceUserIds: ["me", "asha"], roleReaderIds: [] },
    "POST /recaps/rcp_1/items/rci_1/task": () => {
      current = recapApprovedAnswer({ state: "available", id: "t", title: "Send the plan", status: "todo" });
      return { id: "t", outcome: "created" };
    },
  });
  await mount();
  await press("Choose transcript segments");
  expect(host.textContent).toContain("Not kept: this person withdrew their consent");
  expect(host.textContent).not.toContain("withheld words");
  await press("1:05 Asha: Text s1");
  await press("Draft recap");
  expect(writes[0].body).toMatchObject({ retryKey: "stable-key", transcriptId: "cap_1", segments: [{ segmentId: "s1", revision: 1, textHash: "h_s1" }] });
  expect(named("Owner of action item 2")!.dataset.value).toBe("");
  expect((named("Check recap") as HTMLButtonElement).disabled).toBe(true);
  await press("Remove action item 2");
  await press("Owner of action item 1");
  await press("Asha");
  await press("Check recap");
  expect(host.textContent).toContain("Shared with: Asha.");
  expect(writes.some((w) => w.path.endsWith("/approve"))).toBe(false);
  await press("Approve recap");
  const approval = writes.find((w) => w.path.endsWith("/approve"))!.body;
  expect(approval).toMatchObject({ approved: true, recipientIds: ["asha"], intelligenceBasis: { reviewHash: "hash" }, items: [{ ownerId: "asha" }] });
  await press("Create task: Send the plan");
  expect(host.textContent).toContain("Can open the task: Founder, Asha.");
  expect(writes.some((w) => w.path.endsWith("/task"))).toBe(false);
  await press("Confirm task");
  expect(host.textContent).toContain("Task: Send the plan · todo");
  expect(writes.filter((w) => w.path.endsWith("/task")).map((w) => w.body)).toEqual([{ reviewHash: "task-hash", confirmAudience: true }]);
});

it("replaces a recap that went stale while it was being published", async () => {
  let current: unknown = recapApprovedAnswer();
  server({
    "GET /recaps": { recaps: [{ id: "rcp_1", state: "approved", mine: true }] },
    "GET /recap-sources": recapSourcesAnswer(),
    "GET /recaps/rcp_1": () => current,
    "POST /recaps/rcp_1/items/rci_1/task-preview": () => {
      current = { recap: { id: "rcp_1", state: "stale", mine: true, staleReason: "source_corrected" } };
      return Object.assign(new Error("The transcript was corrected."), { status: 409, code: "recap_stale" });
    },
  });
  await mount();
  await press("Open recap");
  await press("Create task: Send the plan");
  expect(host.textContent).toContain("Out of date");
  expect(host.textContent).not.toContain("Send the plan");
});

it("shows the words behind every entry, before and after approval", async () => {
  let current: unknown = recapDraftAnswer();
  server({ "GET /recaps": { recaps: [{ id: "rcp_1", state: "draft", mine: true }] }, "GET /recap-sources": recapSourcesAnswer(), "GET /recaps/rcp_1": () => current });
  await mount();
  await press("Open recap");
  const behind = (what: string) => host.querySelector(`[aria-label="Transcript behind ${what}"]`)?.textContent;
  expect(behind("summary point 1")).toBe("1:05 Asha: Text s1");
  expect(behind("action item 1")).toBe("1:05 Asha: Text s11:02:05 Asha: Text s2");
  current = recapApprovedAnswer();
  await press("Back");
  await press("Open recap");
  expect(behind("summary point 1")).toBe("1:05 Asha: Text s1");
  expect(behind("Send the plan")).toBe("1:05 Asha: Text s1");
});

it("shows the budget while selecting and never sends a selection that is too long", async () => {
  const segments = ["a", "b", "c"].map((id, i) => ({ segmentId: id, revision: 1, textHash: id, startMs: 0, endMs: i, speakerName: "Asha", text: "काम " + id, selectable: true }));
  const writes = server({
    "GET /recaps": { recaps: [] },
    "GET /recap-sources": recapSourcesAnswer({ segments, limits: { segments: 200, characters: 12, bytes: 60000 } }),
    "POST /recaps": recapDraftAnswer(),
  });
  await mount();
  await press("Choose transcript segments");
  for (const s of segments) await press("0:00 Asha: " + s.text);
  expect(host.textContent).toContain("18 of 12 characters chosen. That is too much for one recap");
  expect((named("Draft recap") as HTMLButtonElement).disabled).toBe(true);
  await press("Choose all that fit");
  expect(host.textContent).toContain("2 of 200 segments and 12 of 12 characters chosen.");
  await press("Draft recap");
  expect(writes[0].body.segments.map((s: any) => s.segmentId)).toEqual(["a", "b"]);
});

it("links an action that is already a task, and says what differs", async () => {
  const writes = server({
    "GET /recaps": { recaps: [{ id: "rcp_1", state: "approved", mine: true }] },
    "GET /recap-sources": recapSourcesAnswer(),
    "GET /recaps/rcp_1": recapApprovedAnswer(),
    "POST /recaps/rcp_1/items/rci_1/task-preview": recapExistingTaskAnswer,
    "POST /recaps/rcp_1/items/rci_1/task": { id: "t", outcome: "existing" },
  });
  await mount();
  await press("Open recap");
  await press("Create task: Send the plan");
  expect(host.textContent).toContain("already a task: Send the plan · todo");
  expect(host.textContent).toContain("Owner: you approved Asha, the task has Founder.");
  await press("Link this task");
  expect(writes.at(-1)!.body).toEqual({ reviewHash: "task-hash", confirmAudience: true });
});

it("explains a missing model and an older server in place", async () => {
  server({ "GET /recaps": { recaps: [] }, "GET /recap-sources": recapSourcesAnswer({ available: false, reasonCode: "provider_unavailable" }) });
  await mount();
  expect(host.textContent).toContain("The local model is not available");
  expect(named("Choose transcript segments")).toBeUndefined();
  server({});
  await act(async () => root.render(<MeetingRecap key="again" call="call" onClose={() => {}} />));
  expect(host.textContent).toContain("There is no recap or transcript here for you.");
});

const refusal = (status: number) => Object.assign(new Error("Server answer"), { status });

it.each([403, 404])("drops a recap that the server refuses at the next read (%i), and keeps it when the server is down", async (status) => {
  let read: unknown = recapApprovedAnswer();
  server({
    "GET /recaps": { recaps: [{ id: "rcp_1", state: "approved", mine: true }] },
    "GET /recap-sources": recapSourcesAnswer(),
    "GET /recaps/rcp_1": () => read,
    "POST /recaps/rcp_1/items/rci_1/task-preview": { outcome: "created", reviewHash: "task-hash", audienceUserIds: ["me"], roleReaderIds: [] },
    "POST /recaps/rcp_1/items/rci_1/task": { id: "t", outcome: "created" },
  });
  await mount();
  await press("Open recap");
  await press("Create task: Send the plan");
  read = refusal(503);
  await press("Confirm task");
  expect(host.textContent).toContain("Send the plan");
  read = refusal(status);
  await press("Confirm task");
  expect(host.textContent).not.toContain("Send the plan");
  expect(host.textContent).toContain("This is not available any more.");
  expect(named("Open recap")).toBeUndefined();
});

it("drops transcript and recaps when the call is refused on the way back", async () => {
  let list: unknown = { recaps: [{ id: "rcp_1", state: "approved", mine: true }] };
  server({ "GET /recaps": () => list, "GET /recap-sources": recapSourcesAnswer(), "GET /recaps/rcp_1": recapApprovedAnswer() });
  await mount();
  await press("Open recap");
  list = refusal(404);
  await press("Back");
  expect(named("Open recap")).toBeUndefined();
  expect(named("Choose transcript segments")).toBeUndefined();
  expect(host.textContent).toContain("This is not available any more.");
});

it("says while a selection or a review is not sent", async () => {
  server({
    "GET /recaps": { recaps: [] },
    "GET /recap-sources": recapSourcesAnswer(),
    "POST /recaps": recapDraftAnswer(),
    "POST /recaps/rcp_1/preview": { reviewHash: "hash", blockedUserIds: [] },
    "POST /recaps/rcp_1/approve": recapApprovedAnswer(),
  });
  // Two forms: the selection and the review
  const typed = () => form.typed.mock.calls.slice(-2).map(([value]) => value);
  await mount();
  await press("Choose transcript segments");
  expect(typed()).toEqual([false, false]);
  await press("1:05 Asha: Text s1");
  expect(typed()).toEqual([true, false]);
  await press("Draft recap");
  expect(form.sent).toHaveBeenCalledTimes(1);
  expect(typed()).toEqual([false, false]);
  await press("Remove action item 2");
  expect(typed()).toEqual([false, true]);
  await press("Owner of action item 1");
  await press("Check recap");
  await press("Approve recap");
  expect(form.sent).toHaveBeenCalledTimes(2);
  expect(typed()).toEqual([false, false]);
});

it("offers a recap only for a completed call", () => {
  const call: ChatCall = { id: "call", kind: "audio", state: "ended", answered: true, createdBy: "me", createdAt: "2026-12-17T10:00:00Z" };
  const onRecap = vi.fn();
  const line = { user: "me", name: "Founder", time: "3:30 pm" };
  const recap = "Recap of the voice call, 3:30 pm";
  act(() => root.render(<CallLine {...line} call={call} onRecap={onRecap} />));
  act(() => named(recap)!.click());
  expect(onRecap).toHaveBeenCalledOnce();
  act(() => root.render(<CallLine {...line} call={{ ...call, state: "missed", answered: false }} onRecap={onRecap} />));
  expect(host.textContent).not.toContain("Recap");
  act(() => root.render(<CallLine {...line} call={call} />));
  expect(host.textContent).not.toContain("Recap");
});
