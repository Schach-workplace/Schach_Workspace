// @vitest-environment happy-dom
// U-FIN-02: the order of saving, uploading and sending. Never sent without the receipt, never a second expense, and
// always the version after the upload. The server here is a small copy of the rules in expenses.go.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import { NativeApiError } from "../../client";
import { keptForms } from "../shell/keepForm";
import type { NativeExpense } from "../shell/workspaceTypes";
import { expenseForm, type PreparedExpense, type SendGoal } from "./useExpenseDraft";
import { clearExpenseRounds, TOO_BIG, useReceiptUpload, WRONG_KIND, type ReceiptUpload, type SendAnswer } from "./useReceiptUpload";

const env = vi.hoisted(() => ({
  client: { endpoint: "https://work.example.test", generation: 1, request: vi.fn() },
  w: { company: "c", session: { user: { id: "me" } } },
  append: vi.fn(),
  camera: vi.fn(),
  permission: vi.fn(),
  document: vi.fn(),
  access: 1,
  size: 2000,
  deleted: [] as string[],
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: env.permission,
  launchCameraAsync: env.camera,
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: env.document }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  File: class {
    uri: string;
    exists = true;
    size = env.size;
    constructor(...parts: string[]) {
      this.uri = parts.join("/");
    }
    async copy() {}
    delete() {
      env.deleted.push(this.uri);
    }
  },
}));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../capture", () => ({
  appendCapture: env.append,
  companyFileIntent: () => ({ captureEpoch: env.access }),
}));
vi.mock("../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));

type Stored = NativeExpense & { receipts: { id: string; fileName: string; size?: number; uploadedBy?: string }[] };
const FORM = expenseForm();
const values: PreparedExpense = {
  version: 0,
  fields: {
    title: "Gloves", vendor: "SafeWorks", invoiceNumber: "", expenseDate: "2026-12-22", amountMinor: 1250050,
    departmentId: "d", categoryId: "k", description: "", receiptExceptionReason: "", projectId: "", taskId: "",
  },
};
const noAnswer = () => new NativeApiError(0, "network", "Cannot reach the server.");
const no = (message: string, status = 422) => new NativeApiError(status, "validation", message);

// The server
let stored: Map<string, Stored>;
let keys: Map<string, string>;
/** What goes wrong at the next request of this kind. "after": the server did it, but its answer gets lost. */
let faults: Partial<Record<"create" | "patch" | "read" | "submit", { error: unknown; after?: boolean }[]>>;
const withFault = <T,>(kind: keyof typeof faults, work: () => T): T => {
  const fault = faults[kind]?.shift();
  if (!fault) return work();
  if (fault.after) work();
  throw fault.error;
};
const only = () => [...stored.values()][0];
function serve(path: string, method = "GET", body: Record<string, unknown> = {}) {
  const [, id, action] = /\/expenses(?:\/([^/]+))?(?:\/(\w+))?$/.exec(path)!;
  if (method === "GET")
    return withFault("read", () => {
      const expense = stored.get(id);
      if (!expense) throw new NativeApiError(404, "not_found", "expense not found");
      return { expense: structuredClone(expense) };
    });
  if (method === "POST" && !id)
    return withFault("create", () => {
      const { retryKey, ...fields } = body as { retryKey: string };
      const known = keys.get(retryKey);
      if (known) return { id: known };
      const made = `e${stored.size + 1}`;
      keys.set(retryKey, made);
      stored.set(made, {
        ...(fields as unknown as Stored), id: made, status: "draft", version: 1, currency: "INR", createdBy: "me", receipts: [],
      });
      return { id: made };
    });
  const expense = stored.get(id)!;
  const { version, ...rest } = body;
  return withFault(action === "transition" ? "submit" : "patch", () => {
    if (version !== expense.version) throw new NativeApiError(409, "version_conflict", "changed");
    if (action === "transition") Object.assign(expense, { status: "submitted" });
    else Object.assign(expense, rest);
    expense.version++;
    return {};
  });
}
const addReceipt = (id: string, name: string, size: number) => {
  const expense = stored.get(id)!;
  expense.receipts.push({ id: `r${expense.receipts.length + 1}`, fileName: name, size, uploadedBy: "me" });
  expense.version++;
};

let hook: ReceiptUpload;
const capture = (value: ReceiptUpload) => {
  hook = value;
};
function Probe({ expense, onHook }: { expense?: NativeExpense; onHook: (value: ReceiptUpload) => void }) {
  const value = useReceiptUpload(expenseForm(expense?.id), expense);
  useEffect(() => onHook(value));
  return null;
}
let root: Root;
const open = (expense?: NativeExpense) => {
  root = createRoot(document.createElement("div"));
  return act(async () => root.render(createElement(Probe, { expense, onHook: capture })));
};
const close = () => act(async () => root.unmount());
async function add(from: "camera" | "file" = "camera") {
  let problem: string | null = null;
  await act(async () => {
    problem = await hook.add(from);
  });
  return problem as string | null;
}
async function run(goal: SendGoal, prepared = values) {
  let answer: SendAnswer | null = null;
  await act(async () => {
    answer = await hook.run(goal, prepared);
  });
  return answer as SendAnswer | null;
}
const calls = (method: string, end: string) =>
  env.client.request.mock.calls.filter(([path, how = "GET"]) => how === method && String(path).endsWith(end));
const creates = () => calls("POST", "/expenses");
const submits = () => calls("POST", "/transition");

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  stored = new Map();
  keys = new Map();
  faults = {};
  env.client.generation = 1;
  env.access = 1;
  env.size = 2000;
  env.deleted = [];
  env.client.request.mockReset().mockImplementation(async (...args: Parameters<typeof serve>) => serve(...args));
  env.append.mockReset().mockImplementation(async (scope: { targetId: string }, file: { name: string; size: number }) =>
    addReceipt(scope.targetId, file.name, file.size));
  env.permission.mockReset().mockResolvedValue({ granted: true });
  env.camera.mockReset().mockResolvedValue({
    canceled: false, assets: [{ uri: "camera.jpg", fileName: "Photo.jpg", mimeType: "image/jpeg" }],
  });
  env.document.mockReset().mockResolvedValue({
    canceled: false, assets: [{ uri: "bill.pdf", name: "bill.pdf", mimeType: "application/pdf" }],
  });
  await open();
});
afterEach(async () => {
  await close();
  clearAllBusinessAttempts();
  clearExpenseRounds();
  keptForms.clear();
});

describe("in the right order", () => {
  it("saves the draft, uploads each photo, and sends the version after the uploads", async () => {
    await add();
    env.size = 3000;
    await add("file");
    expect(env.client.request).not.toHaveBeenCalled();
    expect(hook.photos.map(({ file }) => file.name)).toEqual(["Photo.jpg", "bill.pdf"]);
    keptForms.keep(FORM, { draft: {} });

    expect(await run("send")).toEqual({ kind: "sent" });
    expect(creates()[0][2]).toEqual({ ...values.fields, retryKey: expect.any(String) });
    expect(env.append.mock.calls.map(([scope, file]) => [scope.targetKind, scope.targetId, file.name])).toEqual([
      ["expense", "e1", "Photo.jpg"], ["expense", "e1", "bill.pdf"],
    ]);
    // 1 after saving, 2 and 3 after the uploads
    expect(submits()[0][2]).toEqual({ version: 3, action: "submit", note: "", overrideReason: "" });
    expect(only()).toMatchObject({ status: "submitted", version: 4 });
    expect(hook).toMatchObject({ photos: [], step: null, savedId: "", round: 0 });
    expect(env.deleted).toHaveLength(2);
    expect(keptForms.has(FORM)).toBe(false);
  });

  it("only saves a draft, with its photo", async () => {
    await add();
    expect(await run("draft")).toEqual({ kind: "saved" });
    expect(only()).toMatchObject({ status: "draft", receipts: [{ fileName: "Photo.jpg" }] });
    expect(submits()).toEqual([]);
  });

  it("makes one expense for a double tap", async () => {
    await act(async () => {
      expect(await Promise.all([hook.run("send", values), hook.run("send", values)])).toEqual([{ kind: "sent" }, null]);
    });
    expect(creates()).toHaveLength(1);
    expect(submits()).toHaveLength(1);
  });
});

describe("saving fails", () => {
  it("makes no second expense after a lost answer, also when the page was closed", async () => {
    faults.create = [{ error: noAnswer(), after: true }];
    await add();
    expect(await run("send")).toMatchObject({ kind: "failed", at: "create" });
    expect(hook.lost).toBe(true);
    await close();
    await open();
    expect(hook).toMatchObject({ lost: true, goal: "send" });
    expect(hook.photos).toHaveLength(1);
    expect(await run("send")).toEqual({ kind: "sent" });
    expect(creates()[1][2]).toEqual(creates()[0][2]);
    expect(stored.size).toBe(1);
  });

  it("gives the form free after a no, with the field", async () => {
    faults.create = [{ error: no("This vendor and invoice number already belong to a non-void expense in this company.") }];
    await add();
    expect(await run("send")).toEqual({
      kind: "refused",
      at: "save",
      words: { text: "This invoice number was already used for this vendor.", field: "invoiceNumber" },
    });
    expect(hook).toMatchObject({ lost: false, savedId: "" });
    expect(hook.photos).toHaveLength(1);
    expect(env.append).not.toHaveBeenCalled();
  });

  it("does not believe a no to the second try: the first one can have worked", async () => {
    faults.create = [{ error: noAnswer(), after: true }, { error: no("Choose an expense category.") }];
    await run("send");
    expect(await run("send")).toMatchObject({ kind: "failed", at: "create" });
    expect(hook.lost).toBe(true);
  });
});

describe("the upload fails", () => {
  it("sends nothing and stays a draft. The second try uploads into the same expense", async () => {
    env.append.mockRejectedValueOnce(new Error("Network request failed"));
    await add();
    expect(await run("send")).toMatchObject({ kind: "failed", at: "upload" });
    expect(only()).toMatchObject({ status: "draft", receipts: [] });
    expect(submits()).toEqual([]);
    expect(hook).toMatchObject({ savedId: "e1", step: null });
    expect(hook.photos).toHaveLength(1);

    expect(await run("send")).toEqual({ kind: "sent" });
    expect(creates()).toHaveLength(1);
    expect(only()).toMatchObject({ status: "submitted", receipts: [{ id: "r1" }] });
  });

  it("does not upload a photo twice when only the answer got lost", async () => {
    env.append.mockImplementationOnce(async (scope, file) => {
      addReceipt(scope.targetId, file.name, file.size);
      throw new Error("Network request failed");
    });
    await add();
    expect(await run("send")).toEqual({ kind: "sent" });
    expect(env.append).toHaveBeenCalledOnce();
    expect(submits()[0][2]).toMatchObject({ version: 2 });
  });

  it("looks again before the second upload: the first can arrive late", async () => {
    env.append.mockRejectedValueOnce(new Error("Network request failed"));
    await add();
    await run("send");
    addReceipt("e1", "Photo.jpg", 2000);
    expect(await run("send")).toEqual({ kind: "sent" });
    expect(env.append).toHaveBeenCalledOnce();
    expect(only().receipts).toHaveLength(1);
  });

  it("says why the server refused the file", async () => {
    env.append.mockRejectedValueOnce(new NativeApiError(413, "file_too_large", "Receipt exceeds the 10 MiB limit."));
    await add();
    expect(await run("send")).toEqual({ kind: "refused", at: "upload", words: { text: TOO_BIG, field: "receipt" } });
    expect(submits()).toEqual([]);
    await act(async () => hook.remove(hook.photos[0].id));
    expect(hook.photos).toEqual([]);
  });

  it("saves changed values into the same draft before it goes on", async () => {
    env.append.mockRejectedValueOnce(new Error("Network request failed"));
    await add();
    await run("send");
    expect(await run("send", { ...values, fields: { ...values.fields, title: "Helmets" } })).toEqual({ kind: "sent" });
    expect(calls("PATCH", "/e1")[0][2]).toMatchObject({ title: "Helmets", version: 1 });
    expect(creates()).toHaveLength(1);
    expect(only()).toMatchObject({ title: "Helmets", status: "submitted" });
  });
});

describe("reading and sending fail", () => {
  it("sends nothing when the new version cannot be read", async () => {
    faults.read = [{ error: noAnswer() }];
    expect(await run("send")).toMatchObject({ kind: "failed", at: "send" });
    expect(submits()).toEqual([]);
    expect(await run("send")).toEqual({ kind: "sent" });
    expect(creates()).toHaveLength(1);
  });

  it("knows that it was sent when only the answer got lost", async () => {
    faults.submit = [{ error: noAnswer(), after: true }];
    expect(await run("send")).toEqual({ kind: "sent" });
    expect(submits()).toHaveLength(1);
  });

  it("looks first and sends nothing twice when nobody knows", async () => {
    faults.submit = [{ error: noAnswer(), after: true }];
    // The reads after saving and after the upload work, the one after sending does not
    const { request } = env.client;
    const serveNow = request.getMockImplementation()!;
    let offline = false;
    request.mockImplementation(async (...args) => {
      if (offline && (args[1] ?? "GET") === "GET") throw noAnswer();
      try {
        return await serveNow(...args);
      } catch (error) {
        offline = true;
        throw error;
      }
    });
    await add();
    expect(await run("send")).toMatchObject({ kind: "failed", at: "unknown" });
    offline = false;
    expect(await run("send")).toEqual({ kind: "sent" });
    expect(submits()).toHaveLength(1);
  });

  it("can send again after it did not arrive", async () => {
    faults.submit = [{ error: noAnswer() }];
    expect(await run("send")).toMatchObject({ kind: "failed", at: "send" });
    expect(only().status).toBe("draft");
    expect(await run("send")).toEqual({ kind: "sent" });
    expect(submits()).toHaveLength(2);
  });

  it("keeps the draft when the server does not take it", async () => {
    faults.submit = [{ error: no("This category requires a receipt or a reason.") }];
    expect(await run("send")).toMatchObject({ kind: "refused", at: "send", words: { field: "receipt" } });
    expect(hook.savedId).toBe("e1");
  });
});

describe("correcting", () => {
  const rejected: Stored = {
    ...(values.fields as unknown as Stored),
    id: "e9", status: "rejected", version: 5, currency: "INR", createdBy: "me", receipts: [{ id: "old", fileName: "old.jpg" }],
  };
  const changed = { version: 5, fields: { ...values.fields, amountMinor: 900 } };
  beforeEach(async () => {
    stored.set("e9", structuredClone(rejected));
    await close();
    await open(rejected);
  });

  it("changes the same expense and sends it", async () => {
    expect(await run("send", changed)).toEqual({ kind: "sent" });
    expect(creates()).toEqual([]);
    expect(calls("PATCH", "/e9")[0][2]).toEqual({ ...changed.fields, version: 5 });
    expect(submits()[0][2]).toMatchObject({ version: 6 });
  });

  it("does not save again what did not change", async () => {
    expect(await run("send", { ...values, version: 5 })).toEqual({ kind: "sent" });
    expect(calls("PATCH", "/e9")).toEqual([]);
    expect(submits()[0][2]).toMatchObject({ version: 5 });
  });

  it("never writes over the change of somebody else", async () => {
    Object.assign(stored.get("e9")!, { title: "Other", version: 6 });
    expect(await run("send", changed)).toEqual({ kind: "conflict", id: "e9" });
    expect(stored.get("e9")).toMatchObject({ title: "Other", status: "rejected" });
    expect(submits()).toEqual([]);
  });

  it("knows that it was saved when only the answer got lost", async () => {
    faults.patch = [{ error: noAnswer(), after: true }];
    expect(await run("send", changed)).toEqual({ kind: "sent" });
    expect(calls("PATCH", "/e9")).toHaveLength(1);
  });

  it("lets go of an expense that is gone", async () => {
    stored.clear();
    faults.patch = [{ error: new NativeApiError(404, "not_found", "expense not found") }];
    expect(await run("send", changed)).toEqual({ kind: "gone" });
  });
});

describe("the access changes", () => {
  it("stops in the middle, and the photos and values are gone", async () => {
    env.append.mockImplementationOnce(async () => {
      env.client.generation++;
      clearExpenseRounds();
    });
    await add();
    expect(await run("send")).toEqual({ kind: "stopped" });
    expect(submits()).toEqual([]);
    expect(hook).toMatchObject({ photos: [], savedId: "", step: null, round: 0 });
    expect(env.deleted).toHaveLength(1);
  });

  it("goes on with the same expense after the app was in the background", async () => {
    env.append.mockImplementationOnce(async () => {
      env.client.generation++;
      throw new Error("Company changed during evidence upload.");
    });
    await add();
    expect(await run("send")).toEqual({ kind: "stopped" });
    expect(hook).toMatchObject({ savedId: "e1", step: null });
    expect(await run("send")).toEqual({ kind: "sent" });
    expect(creates()).toHaveLength(1);
  });

  it("throws a photo away that comes back into another company", async () => {
    env.camera.mockImplementationOnce(async () => {
      env.access++;
      return { canceled: false, assets: [{ uri: "camera.jpg", mimeType: "image/jpeg" }] };
    });
    expect(await add()).toBeNull();
    expect(hook.photos).toEqual([]);
  });
});

describe("choosing a file", () => {
  it("says what is wrong with it, and keeps no copy", async () => {
    env.size = 11 * 1024 * 1024;
    expect(await add("file")).toBe(TOO_BIG);
    env.size = 0;
    expect(await add("file")).toBe("This file is empty. Choose another one.");
    env.size = 2000;
    env.document.mockResolvedValue({ canceled: false, assets: [{ uri: "a.heic", name: "a.heic", mimeType: "image/heic" }] });
    expect(await add("file")).toBe(WRONG_KIND);
    expect(hook.photos).toEqual([]);
    expect(env.deleted).toHaveLength(3);
  });

  it("remembers that the camera is off, and adds nothing when the person goes back", async () => {
    env.permission.mockResolvedValueOnce({ granted: false });
    await add();
    expect(hook.cameraOff).toBe(true);
    await act(async () => hook.closeCameraOff());
    env.camera.mockResolvedValueOnce({ canceled: true, assets: null });
    expect(await add()).toBeNull();
    expect(hook).toMatchObject({ cameraOff: false, photos: [] });
  });
});
