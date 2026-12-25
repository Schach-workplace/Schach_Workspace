// @vitest-environment happy-dom
// U-PEOPLE-08: files and their limits, the numbers of the check, the lost answer with the same key, and the clear words.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { peopleImportMaxBytes, type PeopleImportPreview } from "../../../../../shared/people/bulkImport";
import { client, NativeApiError } from "../../../client";
import { importErrorText, importNumbers, useBulkImport } from "./useBulkImport";

const env = vi.hoisted(() => ({
  w: {} as any, request: vi.fn(), picker: vi.fn(), share: vi.fn(), deleted: vi.fn(), sent: vi.fn(), size: 60, text: "a\n1\n",
  os: "ios",
}));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => env.sent }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: env.picker }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "cache:/" } },
  File: class {
    exists = true;
    constructor(private uri: string) {}
    get size() {
      return env.size;
    }
    text = async () => env.text;
    base64 = async () => env.text;
    delete() {
      env.deleted(this.uri);
    }
  },
}));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return env.os;
    },
  },
}));
vi.mock("../../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../../shareDocument", () => ({ shareDocument: env.share }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../client", () => ({
  client: { endpoint: "https://test.invalid", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));

const check: PeopleImportPreview = {
  previewKey: "key", issues: [],
  departments: [
    { row: 2, name: "Design", description: "", color: "" },
    { row: 3, name: "Site", description: "", color: "", existingId: "d1" },
  ],
  employees: (["invite", "replace_invite", "member", "assign_id"] as const).map((action, row) => ({
    row, action, email: `${row}@example.test`, department: "", role: "member", title: "", capacity: 40,
  })),
};
let root: Root;
let hook: ReturnType<typeof useBulkImport>;
function Probe() {
  const value = useBulkImport();
  useLayoutEffect(() => {
    hook = value;
  });
  return null;
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearAllBusinessAttempts();
  vi.resetAllMocks();
  env.size = 60;
  env.text = "a\n1\n";
  env.os = "ios";
  client.generation = 1;
  env.w = {
    company: "c", session: { user: { id: "me" } }, foreground: true, policyEpoch: 0, refresh: vi.fn(async () => {}),
    work: {
      readBasis: "b", peopleBulkImportEnabled: true,
      me: { id: "me", role: "founder", departmentId: "", managerId: "", memberAccessEpoch: 1 },
    },
  };
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
});
afterEach(() => act(async () => root.unmount()));
const pick = (name: string) => env.picker.mockResolvedValue({ canceled: false, assets: [{ uri: `cache:/${name}`, name }] });
const run = (what: () => Promise<void>) => act(async () => what());

it("takes two CSV files, checks them and removes the copies of the picker", async () => {
  pick("departments.csv");
  await run(() => hook.choose("departments"));
  pick("people.csv");
  await run(() => hook.choose("employees"));
  expect(env.deleted.mock.calls).toEqual([["cache:/departments.csv"], ["cache:/people.csv"]]);
  env.request.mockResolvedValue(check);
  await run(() => hook.inspect());
  expect(env.request).toHaveBeenCalledWith("/companies/c/people/import/preview", "POST", {
    departmentsCsv: "a\n1\n",
    employeesCsv: "a\n1\n",
  });
  expect(hook.preview).toEqual(check);
});

it("keeps the chosen file when the window of the phone sent the app to the back meanwhile", async () => {
  const again = (change: object) => {
    env.w = { ...env.w, ...change };
    return act(async () => root.render(createElement(Probe)));
  };
  env.os = "android";
  let choose!: (picked: unknown) => void;
  env.picker.mockImplementationOnce(() => new Promise((resolve) => (choose = resolve)));
  let choosing!: Promise<void>;
  await act(async () => {
    choosing = hook.choose("departments");
  });
  const { work } = env.w;
  client.generation = 2;
  await again({ foreground: false, work: null });
  await act(async () => {
    choose({ canceled: false, assets: [{ uri: "content://test/departments.csv", name: "departments.csv", size: 60 }] });
    await choosing;
  });
  await again({ foreground: true, work });
  expect(hook.files.departments).toEqual({ name: "departments.csv", text: "a\n1\n", bytes: 60 });
  expect(hook.typed).toBe(true);
  // Android reads the file where it is, so there is no copy to remove
  expect(env.picker).toHaveBeenCalledWith(expect.objectContaining({ copyToCacheDirectory: false }));
  expect(env.deleted).not.toHaveBeenCalled();
});

it("sends exactly the checked file again after a lost answer, with the same key", async () => {
  pick("people.xlsx");
  await run(() => hook.choose("workbook"));
  env.request.mockResolvedValueOnce(check);
  await run(() => hook.inspect());
  expect(env.sent).not.toHaveBeenCalled();
  env.request.mockRejectedValueOnce(new Error("Lost"));
  await run(() => hook.apply());
  expect(hook.unknown).toBe(true);
  expect(hook.typed).toBe(true);
  env.request.mockResolvedValueOnce({ departmentsCreated: 1, invitationsQueued: 2 });
  await run(() => hook.apply());
  const [, first, second] = env.request.mock.calls;
  expect(first).toEqual([
    "/companies/c/people/import/apply", "POST",
    { staffWorkbook: "a\n1\n", previewKey: "key", retryKey: expect.any(String) },
  ]);
  expect(second).toEqual(first);
  expect(hook.unknown).toBe(false);
  expect(hook.result).toEqual({ departmentsCreated: 1, invitationsQueued: 2 });
  expect(env.sent).toHaveBeenCalledOnce();
  expect(env.w.refresh).toHaveBeenCalledOnce();
});

it("is only for company leaders", async () => {
  env.w = { ...env.w, work: { ...env.w.work, me: { ...env.w.work.me, role: "member" } } };
  await act(async () => root.render(createElement(Probe)));
  expect(hook.allowed).toBe(false);
  await run(() => hook.choose("workbook"));
  expect(env.picker).not.toHaveBeenCalled();
});

it("refuses another kind of file, an empty one and one that is too big", async () => {
  const wrong = async (name: string, kind: "workbook" | "employees") => {
    pick(name);
    await run(() => hook.choose(kind));
    expect(hook.files).toEqual({});
    return importErrorText(hook.error);
  };
  expect(await wrong("people.pdf", "workbook")).toContain("ends with .xlsx");
  expect(await wrong("people.xlsx", "employees")).toContain("ends with .csv");
  env.text = "";
  expect(await wrong("people.csv", "employees")).toContain("empty");
  env.size = peopleImportMaxBytes + 1;
  expect(await wrong("people.csv", "employees")).toContain("too big");
});

it("needs a new check when something changed, and keeps the files", async () => {
  pick("people.xlsx");
  await run(() => hook.choose("workbook"));
  env.request.mockResolvedValueOnce(check);
  await run(() => hook.inspect());
  env.request.mockRejectedValueOnce(new NativeApiError(409, "people_import_stale", "Stale"));
  await run(() => hook.apply());
  expect(hook.preview).toBeUndefined();
  expect(hook.unknown).toBe(false);
  expect(hook.files.workbook?.name).toBe("people.xlsx");
  expect(importErrorText(hook.error)).toContain("Check the file again");
});

it("gives the result before the page starts again", async () => {
  pick("people.xlsx");
  await run(() => hook.choose("workbook"));
  env.request.mockResolvedValueOnce(check).mockResolvedValueOnce({ departmentsCreated: 1, invitationsQueued: 2 });
  await run(() => hook.inspect());
  const saved = vi.fn();
  await run(() => hook.apply(saved));
  expect(saved).toHaveBeenCalledWith({ departmentsCreated: 1, invitationsQueued: 2 });
  expect(hook.typed).toBe(false);
});

it("does nothing when the server does not allow it", async () => {
  env.w = { ...env.w, work: { ...env.w.work, peopleBulkImportEnabled: false } };
  await act(async () => root.render(createElement(Probe)));
  expect(hook.allowed).toBe(false);
  await run(() => hook.choose("workbook"));
  expect(env.picker).not.toHaveBeenCalled();
});

it("counts what the import does", () => {
  expect(importNumbers(check)).toEqual({ departments: 1, replacements: 1, invitations: 2, assignments: 1, changes: 4 });
});

it("has clear words for a limit and for no internet", () => {
  expect(importErrorText(new NativeApiError(429, "people_import_rate_limit", "x"))).toContain("15 minutes");
  expect(importErrorText(new NativeApiError(0, "network", "x"))).toContain("internet");
  expect(importErrorText(new NativeApiError(422, "validation", "Use at most 200 rows."))).toBe("Use at most 200 rows.");
});
