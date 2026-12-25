// @vitest-environment happy-dom
// C-KPI-06: the list and the form of saved reports, with one clear text for each thing that is missing. Holds the cases
// of src/SavedReports.test.tsx, with the real reading and sending of the app.
import { act, cloneElement, createElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import { NativeApiError } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";
import { SavedReportFormScreen } from "./SavedReportFormScreen";
import { SavedReportsScreen } from "./SavedReportsScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  request: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
  say: vi.fn(),
  sent: vi.fn(),
  typed: false,
}));
vi.mock("../../client", () => ({
  client: { endpoint: "https://owned.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-router", () => ({ router: { push: env.push, back: env.back, canGoBack: () => true } }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: null }) }));
vi.mock("../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed = typed;
    return env.sent;
  },
}));
vi.mock("../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ floating, strip, children }: any) => createElement("main", {}, children, strip, floating),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return { icons: new Proxy({}, { get: (_target, name) => (made[String(name)] ??= () => createElement("i")) }) };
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

const configuration = {
  name: "Monday report",
  basis: "task_history_v1",
  filters: { ownerId: "", departmentId: "", projectId: "" },
  periodRule: "previous_week",
  from: "",
  to: "",
  timezonePolicy: "company_at_resolution",
  reportZone: "",
  recipientIds: ["me"],
};
const plan = {
  id: "rs_1",
  version: 1,
  definitionRevision: 2,
  weekdays: [1],
  localMinute: "09:00",
  scheduleZone: "Asia/Kolkata",
  nextOccurrenceUTC: "2026-12-28T03:30:00Z",
  state: "active",
};

/** A small copy of the rules of the server. */
let server: { definition: any; schedule: any };
let recipients: { id: string; name: string }[];
let sent: { method: string; path: string; body: any }[];
let fail: ((method: string, path: string) => void) | null;
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  vi.resetAllMocks();
  clearAllBusinessAttempts();
  clearAllDrafts();
  server = {
    definition: { id: "rd_1", version: 2, state: "active", configuration },
    schedule: { id: "" },
  };
  recipients = [
    { id: "me", name: "Rohan Mehta" },
    { id: "aditi", name: "Aditi Rao" },
  ];
  sent = [];
  fail = null;
  env.request.mockImplementation(async (path: string, method = "GET", body?: any) => {
    const place = path.replace("/companies/co", "");
    if (method !== "GET") sent.push({ method, path: place, body });
    fail?.(method, place);
    if (method === "GET") {
      if (place === "/projects") return { projects: [{ id: "p1", name: "Phoenix" }] };
      if (place === "/reports/definitions/recipients") return { recipients };
      if (place === "/reports/definitions/orphans") return { orphans: [] };
      if (place === "/reports/definitions") return { definitions: [server.definition] };
      return { ...server };
    }
    if (place.endsWith("/generate")) return { snapshotId: "hs_1" };
    if (place.endsWith("/schedule")) {
      const { weekdays, localMinute, scheduleZone, state } = body;
      server = {
        definition: { ...server.definition, version: body.expectedDefinitionVersion + 1 },
        schedule: { ...plan, version: body.expectedScheduleVersion + 1, weekdays, localMinute, scheduleZone, state },
      };
      return { ...server };
    }
    server = {
      definition: {
        id: method === "POST" ? "rd_new" : server.definition.id,
        version: method === "POST" ? 1 : body.expectedVersion + 1,
        state: body.state ?? "active",
        configuration: body.configuration,
      },
      schedule: method === "POST" ? { id: "" } : { ...server.schedule, state: "paused" },
    };
    return { definition: server.definition };
  });
  env.w = {
    company: "co",
    session: { user: { id: "me" } },
    foreground: true,
    policyEpoch: 0,
    recordEpoch: 0,
    attentionEpoch: 0,
    executionEpoch: 0,
    work: {
      readBasis: "basis",
      me: { id: "me", role: "head" },
      people: [
        { id: "me", name: "Rohan Mehta", active: true },
        { id: "aditi", name: "Aditi Rao", active: true },
      ],
      departments: [],
      company: { id: "co", timezone: "Asia/Kolkata" },
      tasks: [],
    },
    refresh: vi.fn().mockResolvedValue(undefined),
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

// A copy: React does not draw the very same element again, and the mocked workspace cannot ask for it as the real one does
const show = (node: ReactElement) =>
  act(async () => {
    root.render(cloneElement(node));
    await vi.advanceTimersByTimeAsync(0);
  });
/** The app reads everything again, as after a sync. */
const readAgain = (node: ReactElement) => {
  env.w = { ...env.w, executionEpoch: env.w.executionEpoch + 1 };
  return show(node);
};
const labelled = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label],[role=button]")].filter(
    (one) => (one.getAttribute("aria-label") ?? one.textContent) === label,
  );
const press = (label: string) =>
  act(async () => {
    const button = labelled(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });
const byId = (id: string) => host.querySelector<HTMLInputElement>(`[data-testid="${id}"]`);
const pressId = (id: string) =>
  act(async () => {
    byId(id)!.click();
    await vi.advanceTimersByTimeAsync(500);
  });
const name = () => byId("saved-report-name");
const type = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name()!, value);
    name()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
const said = () => env.say.mock.calls.at(-1)?.[0];
const SAVE = "Save this report";
const SWITCH_OFF = "Send it automatically, You make it yourself";
const form = <SavedReportFormScreen id="rd_1" />;
const newForm = <SavedReportFormScreen id="" />;

describe("the list", () => {
  it("shows the time, On or Paused, and the next sending", async () => {
    server.schedule = plan;
    await show(<SavedReportsScreen />);
    expect(labelled("Monday report. On. Last week. Next time: 28 December 2026, 9:00 am")).toHaveLength(1);
    server = { definition: { ...server.definition, state: "paused" }, schedule: { ...plan, state: "paused" } };
    await readAgain(<SavedReportsScreen />);
    expect(labelled("Monday report. Paused. Last week")).toHaveLength(1);
    await press("Monday report. Paused. Last week");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/report/saved", params: { company: "co", id: "rd_1" } });
    await pressId("saved-report-new");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/report/saved", params: { company: "co", form: "new" } });
  });

  it("says when there is none, and offers a viewer no new one", async () => {
    env.w.work.me.role = "viewer";
    const answer = env.request.getMockImplementation()!;
    env.request.mockImplementation(async (path: string, ...rest: any[]) =>
      path.endsWith("/reports/definitions") ? { definitions: [] } : answer(path, ...rest),
    );
    await show(<SavedReportsScreen />);
    expect(host.textContent).toContain("No saved reports yet");
    expect(byId("saved-report-new")).toBeNull();
    // Only leaders see the reports of people who left
    expect(host.textContent).not.toContain("Reports of people who left");
  });
});

describe("the form", () => {
  it("says what is missing, one thing after the other", async () => {
    await show(newForm);
    await press(SAVE);
    expect(host.textContent).toContain("Give the report a name.");
    await type("Monday report");
    await press("Who gets it, required, Rohan Mehta (you)");
    await press("Rohan Mehta (you)");
    await press("Done");
    await press(SAVE);
    expect(host.textContent).toContain("Choose who gets the report.");
    await press("Who gets it, required, nothing chosen, Choose who gets the report.");
    await press("Aditi Rao");
    await press("Done");
    await press(SWITCH_OFF);
    await press("Monday");
    await press(SAVE);
    expect(host.textContent).toContain("Choose a day.");
    expect(sent).toEqual([]);
  });

  it("saves a new report and its sending with one Save", async () => {
    await show(newForm);
    expect(env.typed).toBe(false);
    await type("  Monday report ");
    expect(env.typed).toBe(true);
    await press("Last week, Monday to Sunday");
    await press(SWITCH_OFF);
    await press(SAVE);
    expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "POST /reports/definitions",
      "PATCH /reports/definitions/rd_new/schedule",
    ]);
    expect(sent[0].body.configuration).toEqual(configuration);
    expect(sent[1].body).toMatchObject({
      expectedDefinitionVersion: 1,
      expectedScheduleVersion: 0,
      weekdays: [1],
      localMinute: "09:00",
      scheduleZone: "Asia/Kolkata",
      state: "active",
    });
    expect(env.sent).toHaveBeenCalled();
    expect(env.back).toHaveBeenCalledOnce();
    expect(said()).toMatchObject({ kind: "done", title: "Report saved", detail: "It is sent automatically." });
  });

  it("sends only the part that failed when Save is pressed again", async () => {
    fail = (_method, path) => {
      if (path.endsWith("/schedule")) throw new NativeApiError(400, "invalid", "Server words");
    };
    await show(newForm);
    await type("Monday report");
    await press(SWITCH_OFF);
    await press(SAVE);
    expect(host.textContent).toContain("It did not work.");
    expect(host.textContent).not.toContain("Server words");
    expect(env.back).not.toHaveBeenCalled();
    fail = null;
    await press(SAVE);
    expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "POST /reports/definitions",
      "PATCH /reports/definitions/rd_new/schedule",
      "PATCH /reports/definitions/rd_new/schedule",
    ]);
    expect(env.back).toHaveBeenCalledOnce();
  });

  it("turns the sending on again after a change of the report, because the server stops it", async () => {
    server.schedule = plan;
    await show(form);
    await type("Weekly report");
    await press(SAVE);
    expect(sent.map(({ path }) => path)).toEqual(["/reports/definitions/rd_1", "/reports/definitions/rd_1/schedule"]);
    expect(sent[0].body).toMatchObject({ expectedVersion: 2, state: "active" });
    expect(sent[1].body).toMatchObject({ expectedDefinitionVersion: 3, expectedScheduleVersion: 1, state: "active" });
  });

  it("sends the same again after a lost answer, then what was typed after it", async () => {
    fail = (method) => {
      if (method === "PATCH") throw new Error("Lost answer");
    };
    await show(form);
    await type("First name");
    await press(SAVE);
    expect(host.textContent).toContain("We do not know yet if it worked.");
    fail = null;
    await type("Second name");
    await press(SAVE);
    expect(sent[1].body).toEqual(sent[0].body);
    expect(sent[2].body).toMatchObject({ expectedVersion: 3, configuration: { name: "Second name" } });
    expect(sent[2].body.retryKey).not.toBe(sent[0].body.retryKey);
    expect(env.back).toHaveBeenCalledOnce();
  });

  it("sends the same days again after a lost answer, then the days that were chosen after it", async () => {
    server.schedule = plan;
    fail = (method) => {
      if (method === "PATCH") throw new Error("Lost answer");
    };
    await show(form);
    await press("Tuesday");
    await press(SAVE);
    expect(sent.map(({ path }) => path)).toEqual(["/reports/definitions/rd_1/schedule"]);
    expect(host.textContent).toContain("We do not know yet if it worked.");
    fail = null;
    await press("Wednesday");
    await press(SAVE);
    expect(sent[0].body).toMatchObject({ weekdays: [1, 2], expectedDefinitionVersion: 2, expectedScheduleVersion: 1 });
    expect(sent[1].body).toEqual(sent[0].body);
    expect(sent[2].body).toMatchObject({ weekdays: [1, 2, 3], expectedDefinitionVersion: 3, expectedScheduleVersion: 2 });
    expect(sent[2].body.retryKey).not.toBe(sent[0].body.retryKey);
    expect(env.back).toHaveBeenCalledOnce();
  });

  it("makes one new report, also when the first answer was lost", async () => {
    fail = (method) => {
      if (method === "POST") throw new Error("Lost answer");
    };
    await show(newForm);
    await type("Monday report");
    await press(SAVE);
    expect(host.textContent).toContain("We do not know yet if it worked.");
    fail = null;
    await press(SAVE);
    expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "POST /reports/definitions",
      "POST /reports/definitions",
    ]);
    expect(sent[1].body).toEqual(sent[0].body);
    expect(env.back).toHaveBeenCalledOnce();
  });

  it("keeps the typed words while it reads again, and says when somebody changed the report", async () => {
    await show(form);
    await type("My name");
    await readAgain(form);
    expect(name()!.value).toBe("My name");
    server.definition = { ...server.definition, version: 5, configuration: { ...configuration, name: "Their name" } };
    await readAgain(form);
    expect(host.textContent).toContain("This report was changed in the meantime.");
    expect(name()!.value).toBe("My name");
    await press(SAVE);
    expect(sent).toEqual([]);
    await press("Load it again");
    expect(name()!.value).toBe("Their name");
    expect(env.typed).toBe(false);
  });

  it("forgets everything when the server refuses the report", async () => {
    await show(form);
    await type("Private words");
    fail = (method, path) => {
      if (method === "GET" && path.endsWith("/rd_1")) throw new NativeApiError(404, "not_found", "Server words");
    };
    await readAgain(form);
    expect(name()).toBeNull();
    expect(host.textContent).toContain("This is not available any more");
    expect(host.textContent).not.toContain("Server words");
    expect(env.typed).toBe(false);
    fail = null;
    await readAgain(form);
    expect(name()!.value).toBe("Monday report");
  });

  it("offers Remove when somebody in the list has left", async () => {
    server.definition = { ...server.definition, configuration: { ...configuration, recipientIds: ["me", "gone"] } };
    await show(form);
    expect(host.textContent).toContain("1 person who gets this report has left.");
    await press("Remove who has left");
    expect(host.textContent).not.toContain("has left.");
    await press(SAVE);
    expect(sent[0].body.configuration.recipientIds).toEqual(["me"]);
  });

  it("makes a copy now, but not from words that are not saved", async () => {
    await show(form);
    await type("Not saved");
    await pressId("saved-report-make");
    expect(said()).toMatchObject({ kind: "missing", title: "Save first" });
    await type("Monday report");
    await pressId("saved-report-make");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ path: "/reports/definitions/rd_1/generate", body: { expectedVersion: 2 } });
    expect(env.push).toHaveBeenLastCalledWith({
      pathname: "/report/[id]",
      params: { id: "hs_1", company: "co", kind: "snapshot" },
    });
  });

  it("asks before it pauses or deletes, also when somebody in the list has left", async () => {
    server.definition = { ...server.definition, configuration: { ...configuration, recipientIds: ["me", "gone"] } };
    await show(form);
    await pressId("saved-report-pause");
    expect(sent).toEqual([]);
    await press("Pause report");
    expect(sent[0].body).toMatchObject({ expectedVersion: 2, state: "paused", configuration: { recipientIds: ["me"] } });
    await readAgain(form);
    expect(host.textContent).toContain("This report is paused.");
    expect(byId("saved-report-make")).toBeNull();
    await pressId("saved-report-delete");
    expect(host.textContent).toContain("You cannot undo this.");
    await press("Delete report");
    expect(sent[1].body).toMatchObject({ expectedVersion: 3, state: "deleted" });
    expect(env.back).toHaveBeenCalledOnce();
  });

  it("is closed for a viewer", async () => {
    env.w.work.me.role = "viewer";
    await show(newForm);
    expect(host.textContent).toContain("You cannot change saved reports");
    expect(name()).toBeNull();
  });
});
