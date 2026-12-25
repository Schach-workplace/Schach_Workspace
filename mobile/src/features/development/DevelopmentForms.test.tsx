// @vitest-environment happy-dom
// M11-T30.3 and .4: the form of a plan and the feedback of the mentor on the page Development, with the real hooks.
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import type { DevelopmentPlan } from "../../../../shared/growth/types";
import { NativeApiError } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";
import { DevelopmentScreen } from "./DevelopmentScreen";
import type { DevelopmentForm } from "./useDevelopment";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), say: vi.fn(), committed: vi.fn() }));
vi.mock("expo-router", () => ({ router: { push: vi.fn() } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: null, retry: async () => {} }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: () => false,
  PageFrame: ({ title, actions = [], children, floating, strip }: any) =>
    createElement(
      "main",
      {},
      createElement("h1", {}, title),
      actions.map((one: any) => createElement("button", { key: one.label, "aria-label": one.label, onClick: one.onPress })),
      children,
      floating,
      createElement("footer", {}, strip),
    ),
}));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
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
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const pilot = (id: string, role: string, skill: string) => ({
  id,
  label: id,
  careerRoles: [role],
  levels: ["foundation", "practitioner"],
  competencies: [{ id: `${id}.one`, label: skill }],
  suggestedLearning: id === "engineering" ? ["Watch one review"] : [],
  roleMeaning: "",
});
const pilots = [pilot("engineering", "Software engineer", "Reliability"), pilot("office", "Coordinator", "Planning")];
const plan: DevelopmentPlan = {
  id: "mine",
  ownerId: "meera",
  pilot: "engineering",
  title: "Lead a design review",
  careerRole: "Software engineer",
  careerLevel: "practitioner",
  competencyIds: ["engineering.one"],
  objective: "Run two reviews",
  learningActions: ["Review a design", "Lead one review"],
  evidenceNote: "",
  mentorId: "arjun",
  state: "active",
  version: 2,
  createdAt: "2026-12-01T08:00:00Z",
  updatedAt: "2026-12-01T08:00:00Z",
};

let plans: DevelopmentPlan[];
let refused: boolean;
let failing: number; // every reading gets this answer. 0: it works
let catalog: () => unknown;
let canReview: boolean;
let writes: { path: string; method: string; body: any }[];
let answers: (() => unknown)[]; // for the next writes; then it works
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  plans = [];
  refused = false;
  failing = 0;
  catalog = () => ({ pilots });
  canReview = false;
  writes = [];
  answers = [];
  env.request.mockReset().mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    if (method !== "GET") {
      writes.push({ path, method, body });
      return (answers.shift() ?? (() => ({ id: "mine", version: 3 })))();
    }
    if (failing) throw new NativeApiError(failing, "code", "Server words");
    if (path.endsWith("/growth/catalog")) return catalog();
    if (path.endsWith("/growth/plans")) return { plans };
    if (refused) throw new NativeApiError(404, "not_found", "Not found");
    return { plan: plans[0], reviews: [], canEdit: !canReview, canReview };
  });
  signIn("meera");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearAllBusinessAttempts();
  clearAllDrafts();
  vi.useRealTimers();
});

function signIn(id: string) {
  const person = (one: string, name: string, more = {}) => ({ id: one, name, title: "", active: true, role: "member", ...more });
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id } },
    refresh: async () => {},
    work: {
      company: { id: "c", timezone: "Asia/Kolkata" },
      me: { id, role: "member" },
      departments: [],
      people: [person("meera", "Meera Iyer"), person("arjun", "Arjun Shah"), person("leela", "Leela", { role: "viewer" })],
    },
  };
}
/** As the route does it. */
function Route() {
  const [form, setForm] = useState<DevelopmentForm | null>(null);
  const [chosen, setChosen] = useState("");
  return (
    <DevelopmentScreen
      chosen={chosen}
      onChoose={setChosen}
      form={form}
      onForm={setForm}
      onCloseForm={() => setForm(null)}
      onCommitted={(id) => {
        env.committed(id);
        setForm(null);
      }}
    />
  );
}
const wait = (ms = 20) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function show() {
  await act(async () => root.render(<Route />));
  await wait();
}
const words = () => host.textContent ?? "";
const strip = () => host.querySelector("footer")?.textContent ?? "";
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label)).at(-1);
async function press(label: string) {
  const button = find(label);
  if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
  await act(async () => button.click());
  await wait(500);
}
const write = (label: string, text: string) =>
  act(async () => {
    const input = find(label) as HTMLInputElement | HTMLTextAreaElement;
    const kind = input.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(kind.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const valueOf = (label: string) => (find(label) as HTMLInputElement | undefined)?.value;

describe("the form of a plan", () => {
  it("asks for the skills on the strip, and saves steps, skills and the mentor", async () => {
    await show();
    await press("New plan");
    await write("Title", "Handover plan");
    await write("Goal", "Lead a handover alone");
    await press("I looked who can read it");
    expect(strip()).toContain("Skills are missing");
    await press("Save");
    expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "missing", title: "Skills are missing" }));
    expect(writes).toEqual([]);

    await press("Reliability");
    await write("Step 1", "Read the\nold plan");
    await press("Add the step Watch one review");
    expect(find("Add the step Watch one review")).toBeUndefined();
    await press("Add a step");
    await press("Mentor");
    expect(find("Leela")).toBeUndefined();
    await press("Arjun Shah");
    expect(words()).toContain("Only you and Arjun Shah can read this.");
    await press("I looked who can read it");
    await press("Save");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      path: "/companies/c/growth/plans",
      method: "POST",
      body: {
        title: "Handover plan",
        competencyIds: ["engineering.one"],
        learningActions: ["Read the old plan", "Watch one review"],
        mentorId: "arjun",
      },
    });
    expect(env.committed).toHaveBeenCalledWith("mine");
    expect(host.querySelector("h1")?.textContent).toBe("Development");
  });

  it("keeps what was typed when the area changes", async () => {
    await show();
    await press("New plan");
    await write("Title", "Handover plan");
    await press("Reliability");
    await press("Office");
    expect(valueOf("Title")).toBe("Handover plan");
    expect(valueOf("Role you want")).toBe("Coordinator");
    expect(find("Planning")?.getAttribute("aria-checked")).toBe("false");
    expect(find("Reliability")).toBeUndefined();
  });

  it("removes a step, asks again after another mentor, and has no area to change", async () => {
    plans = [plan];
    await show();
    await press("Edit plan");
    expect(find("Area")).toBeUndefined();
    await press("Remove step 1");
    await press("I looked who can read it");
    await press("Mentor");
    await press("No mentor");
    expect(strip()).toContain("1 check left");
    await press("I looked who can read it");
    expect(strip()).toContain("Only you can read this");
    await press("Save");
    expect(writes[0]).toMatchObject({
      method: "PATCH",
      body: { learningActions: ["Lead one review"], mentorId: "", expectedVersion: 2 },
    });
  });

  it("sends the same plan again after a lost answer", async () => {
    plans = [plan];
    answers = [() => { throw new Error("No answer"); }];
    await show();
    await press("Edit plan");
    await write("Title", "New title");
    await press("I looked who can read it");
    await press("Save");
    expect(words()).toContain("We do not know if the plan was saved.");
    await press("Try again");
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
  });

  it("archives only after the question", async () => {
    plans = [plan];
    await show();
    await press("Edit plan");
    await press("Archive plan");
    expect(writes).toEqual([]);
    await press("Archive plan");
    expect(writes[0].body).toMatchObject({ state: "archived", title: "Lead a design review", expectedVersion: 2 });
  });

  /** The access is checked again, so everything is read again. */
  async function readAgain() {
    env.w = { ...env.w, executionEpoch: (env.w.executionEpoch ?? 0) + 1 };
    await show();
  }

  it("keeps the field and the words while the choices are read again", async () => {
    await show();
    await press("New plan");
    await write("Title", "Keep me");
    const field = find("Title");
    let release: (value: unknown) => void = () => {};
    catalog = () => new Promise((resolve) => (release = resolve));
    await readAgain();
    expect(find("Title")).toBe(field);
    expect(valueOf("Title")).toBe("Keep me");
    await act(async () => release({ pilots }));
    await wait();
    expect(find("Title")).toBe(field);
    expect(valueOf("Title")).toBe("Keep me");
  });

  it("closes a new plan for good when the server refuses its choices, and says so", async () => {
    await show();
    await press("New plan");
    await write("Title", "Typed title");
    catalog = () => {
      throw new NativeApiError(404, "not_found", "Not found");
    };
    await readAgain();
    expect(find("Title")).toBeUndefined();
    expect(words()).toContain("You cannot make or change a plan now.");
    expect(find("New plan")).toBeUndefined();
    catalog = () => ({ pilots });
    await readAgain();
    expect(find("Title")).toBeUndefined();
    expect(find("New plan")).toBeDefined();
  });

  it("closes for good when the server refuses the plan", async () => {
    plans = [plan];
    await show();
    await press("Edit plan");
    refused = true;
    await wait(15_000);
    expect(words()).toContain("This is not available any more.");
    refused = false;
    await wait(15_000);
    expect(host.querySelector("h1")?.textContent).toBe("Development");
  });
});

describe("the feedback of the mentor", () => {
  beforeEach(() => {
    signIn("arjun");
    plans = [plan];
    canReview = true;
  });
  async function open() {
    await show();
    await press("Meera Iyer: Lead a design review");
    await press("Write feedback");
  }

  it("needs both texts and belongs to the version that was read", async () => {
    await open();
    await press("Send feedback");
    expect(words()).toContain("Write what you see.");
    expect(words()).toContain("Write one next step.");
    await write("What I see", "Clear questions");
    await write("Next step", "Lead the next one");
    await press("Send feedback");
    expect(writes).toEqual([
      {
        path: "/companies/c/growth/plans/mine/reviews",
        method: "POST",
        body: { feedback: "Clear questions", nextStep: "Lead the next one", expectedVersion: 2, retryKey: expect.any(String) },
      },
    ]);
    expect(env.committed).toHaveBeenCalledWith("mine");
  });

  it.each([
    [403, false],
    [503, true],
  ])("after the answer %s to a later reading the open feedback stays: %s", async (status, stays) => {
    await open();
    await write("What I see", "Clear questions");
    failing = status;
    await wait(15_000);
    expect(valueOf("What I see")).toBe(stays ? "Clear questions" : undefined);
    expect(words().includes("Lead a design review")).toBe(stays);
    failing = 0;
    await wait(15_000);
    expect(words()).toContain("Lead a design review");
    expect(valueOf("What I see")).toBe(stays ? "Clear questions" : undefined);
  });

  it("says when the plan takes no feedback any more, and keeps the words", async () => {
    await open();
    await write("What I see", "Clear questions");
    canReview = false;
    plans = [{ ...plan, state: "archived", version: 3 }];
    await wait(15_000);
    expect(words()).toContain("This plan takes no feedback any more.");
    expect(find("Send feedback")).toBeUndefined();
    expect(valueOf("What I see")).toBe("Clear questions");
  });
});
