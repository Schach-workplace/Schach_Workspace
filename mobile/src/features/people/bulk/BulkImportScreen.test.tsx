// @vitest-environment happy-dom
// U-PEOPLE-08: no Import button while a problem is open, the old links that stop, and a lost answer.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PeopleImportPreview } from "../../../../../shared/people/bulkImport";
import type { AppMessage } from "../../shell/messages";
import { BulkImportScreen } from "./BulkImportScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  form: {} as any,
  say: vi.fn(),
  params: {} as Record<string, string>,
  offline: false,
  router: { dismissTo: vi.fn(), setParams: vi.fn() },
}));
vi.mock("./useBulkImport", async (original) => ({
  ...(await original<typeof import("./useBulkImport")>()),
  useBulkImport: () => env.form,
}));
vi.mock("expo-router", () => ({
  router: env.router,
  useLocalSearchParams: () => env.params,
  usePreventRemove: () => () => {},
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: vi.fn() }));
vi.mock("expo-file-system", () => ({ File: class {}, Paths: {} }));
vi.mock("../../../shareDocument", () => ({ shareDocument: vi.fn() }));
vi.mock("../../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../../client", () => ({ client: {}, NativeApiError: class extends Error {} }));
vi.mock("../../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../../shell/PageFrame", () => ({
  isOffline: () => env.offline,
  PageFrame: ({ children, strip }: { children: ReactNode; strip?: ReactNode }) => (
    <main>
      {children}
      <footer>{strip}</footer>
    </main>
  ),
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, children, actions }: { open: boolean; children?: ReactNode; actions?: ReactNode }) =>
    open ? (
      <section role="dialog">
        {children}
        {actions}
      </section>
    ) : null,
}));
vi.mock("../../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: 1, large: false }),
  useReduceMotion: () => true,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return { ...web, Platform: { ...web.Platform, OS: "android" } };
});

const person = { email: "asha@example.test", department: "Site", role: "member", title: "Engineer", capacity: 40 };
const good: PeopleImportPreview = {
  previewKey: "key",
  issues: [],
  departments: [{ row: 2, name: "Site", description: "", color: "" }],
  employees: [
    { ...person, row: 2, name: "Asha Rao", action: "invite" },
    { ...person, row: 3, email: "old@example.test", action: "replace_invite" },
  ],
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") });
  vi.clearAllMocks();
  env.params = {};
  env.offline = false;
  env.w = { company: "c", work: { me: { id: "me", role: "founder" }, peopleBulkImportEnabled: true } };
  env.form = {
    ready: true, allowed: true, files: {}, typed: false, preview: undefined, error: null, busy: false, locked: false,
    unknown: false, choose: vi.fn(), inspect: vi.fn(async () => {}), apply: vi.fn(async () => {}), share: vi.fn(),
    abandon: vi.fn(), change: vi.fn(), clear: vi.fn(), discard: vi.fn(),
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = () => act(async () => root.render(<BulkImportScreen />));
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].findLast((one) => one.getAttribute("aria-label") === label);
const press = (label: string) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 500); // two taps close together are one double tap
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;

it("asks for a file first, and forgets the files when the kind changes", async () => {
  await show();
  await press("Check file");
  expect(said()).toMatchObject({ kind: "missing", title: "No file yet" });
  expect(env.form.inspect).not.toHaveBeenCalled();
  await press("Choose the file, Excel file");
  expect(env.form.choose).toHaveBeenCalledWith("workbook");
  await press("Two CSV files");
  expect(env.form.clear).toHaveBeenCalledOnce();
  await press("Choose the file, People");
  expect(env.form.choose).toHaveBeenLastCalledWith("employees");
  await press("Share an empty file, Departments");
  expect(env.form.share).toHaveBeenCalledWith("departments");
});

it("checks a chosen file, but not without internet", async () => {
  env.form.files = { workbook: { name: "people.xlsx", text: "x", bytes: 60 } };
  env.offline = true;
  await show();
  await press("Check file");
  expect(said()).toMatchObject({ kind: "failed", title: "No internet" });
  env.offline = false;
  await show();
  await press("Check file");
  expect(env.form.inspect).toHaveBeenCalledOnce();
});

it("shows the row and the problem, and no Import", async () => {
  env.form.preview = {
    ...good,
    previewKey: undefined,
    issues: [{ file: "employees", row: 7, message: "The email is written twice." }],
  };
  await show();
  expect(host.textContent).toContain("People, row 7");
  expect(host.textContent).toContain("The email is written twice.");
  expect(host.textContent).toContain("1 problem");
  expect(find("Import")).toBeUndefined();
  await press("Change the file");
  expect(env.form.change).toHaveBeenCalledOnce();
});

it("has no Import when nothing changes", async () => {
  env.form.preview = { ...good, departments: [], employees: [{ ...person, row: 2, action: "member" }] };
  await show();
  expect(host.textContent).toContain("Nothing to import");
  expect(find("Import")).toBeUndefined();
});

it("says that old links stop, imports, and keeps the result in the address", async () => {
  env.form.preview = good;
  env.form.apply.mockImplementation(async (saved: (result: object) => void) =>
    saved({ departmentsCreated: 1, invitationsQueued: 2 }),
  );
  await show();
  expect(host.textContent).toContain("1 person has an open invitation");
  expect(host.textContent).toContain("the old link stops working");
  await press("Import");
  expect(env.router.setParams).toHaveBeenCalledWith({ departments: "1", invitations: "2", ids: "0" });
});

it("draws a long file in steps, but counts and imports all of it", async () => {
  const employees = Array.from({ length: 45 }, (_, at) => ({
    ...person, row: at + 2, name: `Person ${at + 1}.`, action: "invite" as const,
  }));
  env.form.preview = { ...good, employees };
  await show();
  // One department and 29 people make the first 30
  expect(host.textContent).toContain("Person 29.");
  expect(host.textContent).not.toContain("Person 30.");
  expect(host.textContent).toContain("45");
  await press("Import");
  expect(env.form.apply).toHaveBeenCalledOnce();
  await press("Show more");
  expect(host.textContent).toContain("Person 45.");
  expect(find("Show more")).toBeUndefined();
});

it("offers only Check again and Discard after a lost answer", async () => {
  env.form.unknown = true;
  env.form.preview = good;
  await show();
  expect(host.textContent).toContain("We do not know if it worked");
  expect(find("Import")).toBeUndefined();
  await press("Check again");
  expect(env.form.apply).toHaveBeenCalledOnce();
});

it("shows the result", async () => {
  env.params = { departments: "1", invitations: "2", ids: "0" };
  await show();
  expect(host.textContent).toContain("The import is done");
  await press("Back to People");
  expect(env.router.dismissTo).toHaveBeenCalledWith({ pathname: "/people", params: { company: "c" } });
});

it("is closed when the server does not allow it", async () => {
  env.w.work.peopleBulkImportEnabled = false;
  await show();
  expect(host.textContent).toContain("This is not switched on");
  expect(find("Check file")).toBeUndefined();
});
