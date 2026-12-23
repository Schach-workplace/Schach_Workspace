// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../shared/business/attempts";
import PeopleRoute from "./PeopleRoute";

type Work = {
  peopleBulkImportEnabled: boolean;
  me: { role: string; memberAccessEpoch: number };
};

const fixture = vi.hoisted(() => ({
  client: {
    endpoint: "https://fixture.invalid",
    generation: 1,
    request: vi.fn(),
  },
  refresh: vi.fn(),
  picker: vi.fn(),
  deleted: vi.fn(),
  work: {
    peopleBulkImportEnabled: true,
    me: { role: "founder", memberAccessEpoch: 1 },
  } as Work | null,
  foreground: true,
  typed: false,
  sent: vi.fn(),
}));
vi.mock("./features/shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    fixture.typed = typed;
    return fixture.sent;
  },
}));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    work: fixture.work,
    foreground: fixture.foreground,
    company: "company",
    session: { user: { id: "founder" } },
    refresh: fixture.refresh,
    policyEpoch: 1,
  }),
}));
vi.mock("./client", () => ({
  client: fixture.client,
  NativeApiError: class extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-router", () => ({
  Redirect: () => null,
  useLocalSearchParams: () => ({}),
}));
vi.mock("./PeopleScreen", () => ({ default: () => null }));
vi.mock("./PeopleOnboarding", () => ({ default: () => null }));
vi.mock("./PeoplePresetEditor", () => ({ default: () => null }));
vi.mock("./AccessReview", () => ({ default: () => null }));
vi.mock("./DepartureHandover", () => ({ default: () => null }));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: fixture.picker }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "cache:/" } },
  File: class {
    size = 60;
    exists = true;
    constructor(private uri: string) {}
    async text() {
      return "department_name\nDesign\n";
    }
    async base64() {
      return "Zml4dHVyZQ==";
    }
    delete() {
      fixture.deleted(this.uri);
    }
  },
}));
vi.mock("./shareDocument", () => ({ shareDocument: vi.fn() }));
vi.mock("./PeoplePage", () => ({
  default: ({ children }: { children: ReactNode }) =>
    createElement("main", {}, children),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({
    title,
    onPress,
    disabled,
  }: {
    title: string;
    onPress: () => void;
    disabled?: boolean;
  }) => createElement("button", { onClick: onPress, disabled }, title),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  StyleSheet: { create: (value: unknown) => value },
  Text: ({ children }: { children: ReactNode }) =>
    createElement("span", {}, children),
  View: ({ children }: { children: ReactNode }) =>
    createElement("div", {}, children),
  FlatList: ({
    data,
    renderItem,
    keyExtractor,
    ListHeaderComponent,
  }: {
    data: object[];
    renderItem: (value: { item: object }) => ReactNode;
    keyExtractor: (item: object) => string;
    ListHeaderComponent: ReactNode;
  }) =>
    createElement(
      "div",
      {},
      ListHeaderComponent,
      ...data.map((item) =>
        createElement("div", { key: keyExtractor(item) }, renderItem({ item })),
      ),
    ),
}));

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  clearAllBusinessAttempts();
  fixture.foreground = true;
  fixture.work = {
    peopleBulkImportEnabled: true,
    me: { role: "founder", memberAccessEpoch: 1 },
  };
  fixture.picker.mockReset();
  fixture.deleted.mockClear();
  fixture.client.generation = 1;
  fixture.client.request.mockReset();
  fixture.refresh.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const render = async () =>
  act(async () => root.render(<PeopleRoute flow="import" />));
const button = (label: string) =>
  [...container.querySelectorAll("button")].find(
    (element) => element.textContent === label,
  );
async function tap(label: string) {
  const element = button(label);
  expect(element, label).toBeDefined();
  expect(element!.disabled, label).toBe(false);
  await act(async () => element!.click());
}

it("gates a directly opened import by the backend flag and current leadership", async () => {
  fixture.work!.peopleBulkImportEnabled = false;
  await render();
  expect(container.textContent).toContain("Bulk import is unavailable");
  fixture.work!.peopleBulkImportEnabled = true;
  fixture.work!.me.role = "member";
  await render();
  expect(button("Choose departments CSV")).toBeUndefined();
  expect(fixture.client.request).not.toHaveBeenCalled();
});

it("retains selection through the native picker and retries exactly the reviewed batch", async () => {
  let returnFromPicker!: (result: unknown) => void;
  fixture.picker.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        returnFromPicker = resolve;
      }),
  );
  fixture.client.request
    .mockResolvedValueOnce({
      issues: [
        { file: "departments", row: 2, message: "Correct the department." },
      ],
      departments: [],
      employees: [],
    })
    .mockResolvedValueOnce({
      previewKey: "reviewed",
      issues: [],
      employees: [],
      departments: [
        { row: 2, name: "Design", color: "#F97316", description: "" },
      ],
    })
    .mockRejectedValueOnce(Error("Lost result"))
    .mockResolvedValueOnce({ departmentsCreated: 1, invitationsQueued: 0 });
  await render();
  await tap("Choose departments CSV");
  const work = fixture.work;
  fixture.foreground = false;
  fixture.work = null;
  fixture.client.generation++;
  await render();
  expect(container.textContent).toContain("Checking company access");
  await act(async () =>
    returnFromPicker({
      canceled: false,
      assets: [
        {
          uri: "content://fixture/departments.csv",
          name: "departments.csv",
          size: 60,
        },
      ],
    }),
  );
  fixture.foreground = true;
  fixture.work = work;
  await render();
  expect(container.textContent).toContain("departments.csv");
  expect(fixture.picker).toHaveBeenCalledWith(
    expect.objectContaining({ copyToCacheDirectory: false }),
  );
  expect(fixture.deleted).not.toHaveBeenCalled();
  await tap("Preview import");
  expect(container.textContent).toContain("Departments row 2");
  expect(button("Confirm import")).toBeUndefined();
  await tap("Change CSV files");
  await tap("Preview import");
  await tap("Confirm import");
  await tap("Retry import");
  expect(fixture.client.request.mock.calls[2]).toEqual(
    fixture.client.request.mock.calls[3],
  );
  expect(fixture.client.request.mock.calls[2][2]).toMatchObject({
    departmentsCsv: "department_name\nDesign\n",
    previewKey: "reviewed",
    retryKey: expect.any(String),
  });
  expect(container.textContent).toContain("Import complete");
  expect(fixture.refresh).toHaveBeenCalledOnce();
});

it.each([false, true])("supports ID-only workbooks and warns on replacements (%s)", async (replace) => {
  fixture.picker.mockResolvedValue({ canceled: false, assets: [{ uri: "content://fictional/staff.xlsx", name: "staff.xlsx" }] });
  fixture.client.request.mockResolvedValueOnce({
    issues: [], previewKey: "review", departments: [], employees: [
      { row: 2, action: "assign_id", name: "Lee", employeeId: "OPS/1" },
      { row: 3, action: "assign_invitation_id", email: "eli@example.invalid", employeeId: "OPS/2" },
      ...(replace ? [{ row: 4, action: "replace_invite", email: "old@example.invalid", capacity: 48 }] : []),
    ],
  }).mockResolvedValueOnce({ departmentsCreated: 0, invitationsQueued: Number(replace), employeeIdsAssigned: 2 });
  await render();
  await tap("Choose staff workbook");
  expect(button("Choose departments CSV")).toBeUndefined();
  await tap("Preview import");
  expect(container.textContent).toContain("Employee IDs to assign: 2");
  expect(container.textContent).toContain("Invitations to queue: " + Number(replace));
  if (replace) expect(container.textContent).toContain("previous links will stop working");
  await tap(replace ? "Confirm import and resend" : "Confirm import");
  expect(fixture.client.request.mock.calls[1][2]).toEqual({
    staffWorkbook: "Zml4dHVyZQ==", previewKey: "review", retryKey: expect.any(String),
  });
  expect(container.textContent).toContain("Employee IDs assigned: 2");
});

it("holds a chosen file and lets go after the import", async () => {
  fixture.sent.mockClear();
  fixture.picker.mockResolvedValue({ canceled: false, assets: [{ uri: "content://fictional/staff.xlsx", name: "staff.xlsx" }] });
  fixture.client.request.mockResolvedValueOnce({
    issues: [], previewKey: "review", departments: [],
    employees: [{ row: 2, action: "assign_id", name: "Lee", employeeId: "OPS/1" }],
  }).mockResolvedValueOnce({ departmentsCreated: 0, invitationsQueued: 0, employeeIdsAssigned: 1 });
  await render();
  expect(fixture.typed).toBe(false);
  await tap("Choose staff workbook");
  expect(fixture.typed).toBe(true);
  await tap("Preview import");
  expect(fixture.sent).not.toHaveBeenCalled();
  await tap("Confirm import");
  expect(fixture.sent).toHaveBeenCalledOnce();
  expect(fixture.typed).toBe(false);
});
