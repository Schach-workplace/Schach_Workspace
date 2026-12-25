// @vitest-environment happy-dom
// A link to the reporting lines also works while the page is open. Found on the emulator, 26 December 2026.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DepartmentsScreen } from "./DepartmentsScreen";

const env = vi.hoisted(() => ({ params: {} as { show?: string } }));
const people = [
  { key: "a", id: "a", name: "Aditi Rao", status: "Active", role: "ceo", departmentId: "d1", managerId: "" },
];
vi.mock("expo-router", () => ({ router: { push: () => {} }, useLocalSearchParams: () => env.params }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({ company: "c", error: "", refresh: () => {} }) }));
vi.mock("../../shell/PageFrame", () => ({ PageFrame: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("./DepartmentSheet", () => ({ DepartmentSheet: () => null }));
vi.mock("./departmentWords", () => ({ headWords: () => "No head yet", managerWords: () => "No manager", peopleWords: () => "1 person" }));
vi.mock("./useDepartments", () => ({
  reportingLines: (rows: typeof people) => [{ key: "none", people: rows }],
  useDepartments: () => ({
    work: { me: people[0], people, departments: [] }, leader: false, everybody: true, rows: people,
    departments: [{ id: "d1", name: "Engineering", color: "" }], invited: { state: "ready", retry: () => {} },
  }),
}));
vi.mock("../../../ui/icons", () => ({ icons: new Proxy({}, { get: () => () => null }) }));
vi.mock("../../../ui/useMotion", () => ({ useTextSize: () => ({ scale: 1, large: false }), useReduceMotion: () => true }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }) }));
vi.mock("react-native", () => vi.importActual<typeof import("react-native")>("react-native-web"));

let root: Root;
let host: HTMLElement;
const draw = (params: { show?: string }) => {
  env.params = params;
  act(() => root.render(<DepartmentsScreen />));
};
const tap = (label: string) =>
  act(() => [...host.querySelectorAll<HTMLElement>("[role]")].find((one) => one.textContent === label)!.click());
const shows = () => (host.textContent!.includes("Aditi Rao") ? "reporting" : host.textContent!.includes("Engineering") ? "departments" : "nothing");

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("opens the list that the link names, also when the page is open already", () => {
  draw({});
  expect(shows()).toBe("departments");
  draw({ show: "reporting" });
  expect(shows()).toBe("reporting");
  draw({ show: "departments" });
  expect(shows()).toBe("departments");
});

it("keeps the choice of the person when the page is drawn again", () => {
  draw({ show: "reporting" });
  tap("Departments");
  expect(shows()).toBe("departments");
  draw({ show: "reporting" });
  expect(shows()).toBe("departments");
});
