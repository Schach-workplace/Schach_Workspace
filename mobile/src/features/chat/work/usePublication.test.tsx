// @vitest-environment happy-dom
// U-CHAT-17 (M7-T19): a changed message asks for a new check, and a second try sends the same key.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllDrafts } from "../../../conversationDrafts";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { usePublication, type Publication, type PublicationOptions, type WorkKind } from "./usePublication";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  w: {
    company: "c",
    session: { user: { id: "u" } },
    refresh: vi.fn(async () => {}),
    work: {
      me: { id: "u", departmentId: "d" },
      people: [{ id: "u", name: "Test Person", departmentId: "d" }],
      company: { timezone: "Asia/Kolkata" },
    },
  },
}));
vi.mock("../../../client", () => ({ client: { endpoint: "https://test", generation: 1, request: env.request } }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));

let root: Root;
let form: Publication;
const onCreated = vi.fn();
function Probe({ revision, kind, seen }: { revision: number; kind: WorkKind; seen: (now: Publication) => void }) {
  seen(
    usePublication({
      w: env.w as unknown as PublicationOptions["w"],
      source: { id: "m", body: "Send the drawings", revision } as Message,
      conversation: { id: "room", version: 3 } as Conversation,
      only: kind,
      toMinor: (amount) => Number(amount) * 100,
      onCreated,
    }),
  );
  return null;
}
const show = (revision = 1, kind: WorkKind = "task") =>
  act(async () => root.render(<Probe key={kind} revision={revision} kind={kind} seen={(now) => (form = now)} />));
const run = (work: () => unknown) => act(async () => void (await work()));
const sent = () =>
  env.request.mock.calls
    .filter(([path, method]) => method === "POST" && !String(path).endsWith("/preview"))
    .map(([path, , body]) => ({ path, body }));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.createElement("div"));
  env.request.mockImplementation(async (path: string) =>
    path.includes("/work-actions?")
      ? { actions: [] }
      : path.endsWith("/preview")
        ? { audienceUserIds: ["u"], notice: "" }
        : { id: "t1", outcome: "created" },
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearAllDrafts();
  env.request.mockReset();
  onCreated.mockReset();
});

async function ready() {
  await show();
  await run(() => form.setDueDate("2026-10-20"));
  await run(() => form.perform(false));
  await run(() => form.setAck(true));
}

it("asks for a new check when the message changed", async () => {
  await ready();
  expect(form.preview).not.toBeNull();
  expect(form.ack).toBe(true);
  await show(2);
  expect(form.preview).toBeNull();
  expect(form.ack).toBe(false);
  await run(() => form.perform(false));
  expect(env.request.mock.lastCall?.[2]).toMatchObject({ sources: [{ messageId: "m", revision: 2 }] });
});

it("sends the same key and the same words in the second try, and only one at a time", async () => {
  await ready();
  const answers = env.request.getMockImplementation()!;
  env.request.mockImplementationOnce(async () => {
    throw Object.assign(new Error("No answer"), { status: 0 });
  });
  await run(() => form.perform(true));
  expect(form.locked).toBe(true);
  expect(form.mayChange).toBe(false);
  env.request.mockImplementation(answers);
  await run(() => Promise.all([form.perform(true), form.perform(true)]));
  expect(sent()).toHaveLength(2);
  expect(sent()[1]).toEqual(sent()[0]);
  expect(onCreated).toHaveBeenCalledExactlyOnceWith({ kind: "task", id: "t1", existing: false });
  expect(form.dueDate).toBe("");
});

it("lets the person change the form after a clear no", async () => {
  await ready();
  env.request.mockImplementationOnce(async () => {
    throw Object.assign(new Error("Choose another owner."), { status: 422 });
  });
  await run(() => form.perform(true));
  expect(form.error).toBe("Choose another owner.");
  expect(form.mayChange).toBe(true);
  await run(() => form.unlock());
  expect(form.locked).toBe(false);
  expect(form.preview).toBeNull();
  expect(form.dueDate).toBe("2026-10-20");
});

// From here: the cases of the old sheets (PublicationSheet, TaskConversion), M7-T21.4
it("needs a new look and a new tick for every change of the form", async () => {
  await ready();
  // As the page does it: change the field, then take the look back
  await run(() => {
    form.setTitle("Send the drawings of the podium");
    form.change();
  });
  expect(form.preview).toBeNull();
  expect(form.ack).toBe(false);
  await run(() => form.perform(false));
  expect(form.preview).not.toBeNull();
  expect(form.ack).toBe(false);
  expect(env.request.mock.lastCall?.[2]).toMatchObject({ task: { title: "Send the drawings of the podium" } });
  // Also a second look at the same words
  await run(() => form.setAck(true));
  await run(() => form.perform(false));
  expect(form.ack).toBe(false);
  expect(sent()).toHaveLength(0);
});

it("shows nobody and makes nothing when the server refuses the look", async () => {
  await show();
  await run(() => form.setDueDate("2026-10-20"));
  env.request.mockRejectedValueOnce(Object.assign(new Error("You cannot make a task here."), { status: 403 }));
  await run(() => form.perform(false));
  expect(form.preview).toBeNull();
  expect(form.error).toBe("You cannot make a task here.");
  expect(form.locked).toBe(false);
  expect(form.mayChange).toBe(false);
  expect(sent()).toHaveLength(0);
});

it("drops the look at an older message that comes late", async () => {
  await show();
  await run(() => form.setDueDate("2026-10-20"));
  let answer!: (value: unknown) => void;
  env.request.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  await act(async () => void form.perform(false));
  await show(2);
  await act(async () => answer({ audienceUserIds: ["u"], notice: "" }));
  expect(form.preview).toBeNull();
});

it("links the task that the message has already", async () => {
  env.request.mockImplementation(async (path: string) =>
    path.includes("/work-actions?")
      ? { actions: [] }
      : path.endsWith("/preview")
        ? { outcome: "existing", existingTaskId: "t9", existingTaskTitle: "Send the plans", audienceUserIds: ["u"], notice: "" }
        : { id: "t9", outcome: "existing" },
  );
  await ready();
  expect(form.preview).toMatchObject({ outcome: "existing", existingTaskTitle: "Send the plans" });
  await run(() => form.perform(true));
  expect(onCreated).toHaveBeenCalledExactlyOnceWith({ kind: "task", id: "t9", existing: true });
});

it("offers only the parts of the message as it is now, and sends the chosen one", async () => {
  const answers = env.request.getMockImplementation()!;
  env.request.mockImplementation(async (path: string) =>
    path.includes("/work-actions?")
      ? { actions: [{ id: "a1", title: "Old part", sourceRevision: 1 }, { id: "a2", title: "Order steel", sourceRevision: 2 }] }
      : answers(path),
  );
  await show(2);
  expect(form.workActions.map(({ id }) => id)).toEqual(["a2"]);
  await run(() => {
    form.setActionId("a2");
    form.setDueDate("2026-10-20");
  });
  await run(() => form.perform(false));
  expect(env.request.mock.lastCall?.[2]).toMatchObject({ actionId: "a2", sources: [{ messageId: "m", revision: 2 }] });
});

it("starts with a new key after the first one was made", async () => {
  await ready();
  await run(() => form.perform(true));
  await ready();
  await run(() => form.perform(true));
  expect(sent()).toHaveLength(2);
  expect(sent()[1].body.retryKey).not.toBe(sent()[0].body.retryKey);
});

it("keeps each kind of work apart and uses the routes of the chat", async () => {
  await show(1, "expense");
  await run(() => form.setAmount("12"));
  await run(() => form.perform(true));
  await show(1, "request");
  expect(form.amount).toBe("");
  await run(() => form.perform(true));
  expect(sent().map(({ path }) => path)).toEqual([
    "/companies/c/conversations/room/expense-conversions",
    "/companies/c/conversations/room/requests",
  ]);
  expect(sent()[0].body).toMatchObject({ expense: { amountMinor: 1200 } });
  expect(sent()[0].body.retryKey).not.toBe(sent()[1].body.retryKey);
});
