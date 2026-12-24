// @vitest-environment happy-dom
// C-KNOW-03, and the states of the page Development: own plan, several plans, the plan of another person, nobody else.
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DevelopmentDetailResult, DevelopmentPlan } from "../../../../shared/growth/types";
import { NativeApiError } from "../../client";
import type { TopBarAction } from "../../ui/TopBar";
import { DevelopmentScreen } from "./DevelopmentScreen";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown> & { work: { me: { id: string; role: string } } },
  push: vi.fn(),
  form: vi.fn(),
  say: vi.fn(),
  request: vi.fn(),
  fontScale: 1,
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: null, retry: async () => {} }) }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ subtitle, actions = [], children, floating, strip }: {
    subtitle?: string;
    actions?: TopBarAction[];
    children?: ReactNode;
    floating?: ReactNode;
    strip?: ReactNode;
  }) =>
    createElement(
      "main",
      {},
      createElement("p", { id: "subtitle" }, subtitle),
      ...actions.map(({ label, onPress }) => createElement("button", { key: label, "aria-label": label, onClick: onPress })),
      children,
      floating,
      strip,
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
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: env.fontScale }),
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const plan: DevelopmentPlan = {
  id: "mine",
  ownerId: "meera",
  pilot: "engineering",
  title: "Lead a design review",
  careerRole: "Software engineer",
  careerLevel: "practitioner",
  competencyIds: ["engineering.reliability"],
  objective: "Run two design reviews alone",
  learningActions: ["Review a system design", "Lead one review"],
  evidenceNote: "Notes of both reviews",
  mentorId: "arjun",
  state: "active",
  version: 2,
  createdAt: "2026-12-01T08:00:00Z",
  updatedAt: "2026-12-01T08:00:00Z",
};
const review = (id: string, planVersion: number, feedback: string) => ({
  id, planId: "mine", mentorId: "arjun", feedback, nextStep: "Plan the next one", planVersion,
  createdAt: "2026-12-03T08:00:00Z",
});
const pilots = [
  {
    id: "engineering", label: "Engineering", careerRoles: ["Software engineer"], levels: ["foundation"],
    competencies: [{ id: "engineering.reliability", label: "Reliability" }], suggestedLearning: [], roleMeaning: "",
  },
];

type Answer = () => unknown;
let server: { catalog: Answer; plans: Answer; plan: (id: string) => unknown };
let plans: DevelopmentPlan[];
let rights: Pick<DevelopmentDetailResult, "canEdit" | "canReview" | "reviews">;
const refuses = (status: number) => () => {
  throw new NativeApiError(status, "code", "The server said no.");
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.fontScale = 1;
  plans = [plan];
  rights = { canEdit: true, canReview: false, reviews: [] };
  server = {
    catalog: () => ({ pilots }),
    plans: () => ({ plans, hasMore: false, cursor: "" }),
    plan: (id) => ({ plan: plans.find((one) => one.id === id), ...rights }),
  };
  env.request.mockReset().mockImplementation(async (path: string, method = "GET") => {
    if (method !== "GET") return { id: "mine", version: 3 };
    if (path.endsWith("/growth/catalog")) return server.catalog();
    if (path.endsWith("/growth/plans")) return server.plans();
    return server.plan(path.split("/").at(-1)!);
  });
  signIn("meera");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

function signIn(id: string, role = "member") {
  env.w = {
    company: "c",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id } },
    refresh: async () => {},
    work: {
      company: { id: "c", timezone: "Asia/Kolkata" },
      me: { id, role },
      people: [
        { id: "meera", name: "Meera Iyer", title: "Site engineer" },
        { id: "arjun", name: "Arjun Shah", title: "Head of Engineering" },
        { id: "founder", name: "Rohan Mehta", title: "Founder" },
      ],
    } as never,
  };
}
/** The route keeps the chosen plan. */
function Route() {
  const [chosen, setChosen] = useState("");
  return <DevelopmentScreen chosen={chosen} onChoose={setChosen} onForm={env.form} />;
}
const wait = (ms = 20) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function show() {
  await act(async () => root.render(<Route />));
  await wait();
}
const words = () => host.textContent ?? "";
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].find((one) => one.getAttribute("aria-label") === label);
async function press(label: string) {
  const button = find(label);
  if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
  await act(async () => button.click());
  await wait(500); // two taps close together are one
}
const subtitle = () => host.querySelector("#subtitle")?.textContent;
const read = (id: string) => env.request.mock.calls.some(([path]) => String(path).endsWith("/plans/" + id));

describe("the own plan", () => {
  it("shows the title, numbered steps, the mentor and the feedback", async () => {
    rights.reviews = [review("r1", 3, "Good start"), review("r2", 5, "Clear questions")];
    await show();
    expect(subtitle()).toBe("Lead a design review");
    expect(find("Step 1, Review a system design")).toBeDefined();
    expect(find("Step 2, Lead one review")).toBeDefined();
    expect(words()).toContain("Only you and your mentor can read this.");
    expect(words().indexOf("Clear questions")).toBeLessThan(words().indexOf("Good start"));
    expect(words()).toContain("Next step: Plan the next one");
    expect(find("Write feedback")).toBeUndefined();

    await press("Arjun Shah, Head of Engineering");
    expect(env.push).toHaveBeenCalledWith({ pathname: "/people/[id]", params: { id: "arjun", company: "c" } });
  });

  it("G-KNOW-B03: has ticks and a bar when the server saves finished steps, and sends a tick", async () => {
    plans = [{ ...plan, learningDone: [true, false] } as DevelopmentPlan];
    await show();
    expect(words()).toContain("1 of 2 steps done");
    expect(find("Review a system design")?.getAttribute("aria-checked")).toBe("true");
    await press("Lead one review");
    const [path, method, body] = env.request.mock.calls.find(([, how]) => how === "PATCH")!;
    expect([path, method]).toEqual(["/companies/c/growth/plans/mine", "PATCH"]);
    expect(body).toEqual({ expectedVersion: 2, learningDone: [true, true], retryKey: expect.any(String) });
    expect(words()).toContain("2 of 2 steps done");
  });

  it("takes a tick back that the server did not save, and says so", async () => {
    plans = [{ ...plan, learningDone: [false, false] } as DevelopmentPlan];
    await show();
    env.request.mockImplementationOnce(async () => {
      throw new Error("No answer");
    });
    await press("Lead one review");
    expect(words()).toContain("0 of 2 steps done");
    expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ kind: "failed", title: "Step not saved" }));
  });

  it("shows the mentor what is finished, without a tick to press", async () => {
    signIn("arjun");
    rights = { canEdit: false, canReview: true, reviews: [] };
    plans = [{ ...plan, learningDone: [true, false] } as DevelopmentPlan];
    await show();
    await press("Meera Iyer: Lead a design review");
    expect(words()).toContain("1 of 2 steps done");
    expect(find("Step 1, Review a system design, Done")).toBeDefined();
    expect(host.querySelector('[role="checkbox"]')).toBeNull();
  });

  it("has no tick and no bar when the server cannot save a finished step", async () => {
    await show();
    expect(host.querySelector('[role="checkbox"], [role="progressbar"]')).toBeNull();
    expect(words()).not.toContain("steps done");
  });

  it("keeps the facts closed until they are opened", async () => {
    await show();
    expect(words()).not.toContain("Run two design reviews alone");
    await press("About this plan, Software engineer, Practised");
    for (const fact of ["Goal, Run two design reviews alone", "Skills, Reliability", "Proof of work, Notes of both reviews"])
      expect(find(fact)).toBeDefined();
  });

  it("opens the forms for a new plan and for this one", async () => {
    await show();
    await press("Edit plan");
    expect(env.form).toHaveBeenLastCalledWith({ kind: "edit", plan: "mine" });
    await press("New plan");
    expect(env.form).toHaveBeenLastCalledWith({ kind: "new" });
  });

  it("C-KNOW-03: says with large text that there is no mentor, and lets the person choose one", async () => {
    env.fontScale = 2;
    plans = [{ ...plan, mentorId: "", title: "A very long title of a plan that needs more than one line on a small phone" }];
    await show();
    expect(words()).toContain("No mentor yet");
    expect(words()).toContain("Choose");
    expect(words()).toContain("Only you can read this.");
    expect(find("Step 2, Lead one review")?.textContent).toContain("Lead one review");
    expect(host.querySelector('[role="checkbox"], [role="progressbar"]')).toBeNull();
    await press("No mentor yet. Choose");
    expect(env.form).toHaveBeenCalledWith({ kind: "edit", plan: "mine" });
  });

  it("only shows the plan to a viewer", async () => {
    signIn("meera", "viewer");
    rights.canEdit = false;
    plans = [{ ...plan, mentorId: "" }];
    await show();
    expect(subtitle()).toBe("Lead a design review");
    expect(find("New plan")).toBeUndefined();
    expect(find("Edit plan")).toBeUndefined();
    expect(find("No mentor yet")).toBeDefined();
    expect(words()).not.toContain("Choose");
  });
});

describe("several plans", () => {
  it("opens the newest own plan and has the others as a choice", async () => {
    plans = [plan, { ...plan, id: "second", title: "Learn planning", createdAt: "2026-12-10T08:00:00Z" }];
    await show();
    expect(subtitle()).toBe("Learn planning");
    expect(find("Learn planning")?.getAttribute("aria-checked")).toBe("true");
    await press("Lead a design review");
    expect(subtitle()).toBe("Lead a design review");
  });

  it("has archived plans at the end", async () => {
    plans = [plan, { ...plan, id: "old", title: "First year", state: "archived" }];
    await show();
    expect(words()).not.toContain("First year");
    const row = host.querySelector<HTMLElement>('[data-testid="development-older"]')!;
    await act(async () => row.click());
    await wait(500);
    const older = [...host.querySelectorAll<HTMLElement>('[role="dialog"] [role="button"], [role="dialog"] button')].find(
      (one) => one.textContent?.includes("First year"),
    )!;
    await act(async () => older.click());
    await wait(500);
    expect(subtitle()).toBe("First year");
    expect(words()).toContain("This is an older plan. It is archived.");
    await press("Lead a design review");
    expect(subtitle()).toBe("Lead a design review");
  });

  it("lets the mentor choose the plan of the other person and write feedback", async () => {
    signIn("arjun");
    rights = { canEdit: false, canReview: true, reviews: [] };
    await show();
    // The own page comes first, and nothing of the other plan is read before it is chosen
    expect(words()).toContain("No plan yet");
    expect(find("My plan")?.getAttribute("aria-checked")).toBe("true");
    expect(read("mine")).toBe(false);

    await press("Meera Iyer: Lead a design review");
    expect(subtitle()).toBe("Lead a design review");
    expect(find("Meera Iyer, Site engineer")).toBeDefined();
    expect(words()).toContain("Only you and Meera Iyer can read this.");
    expect(find("Edit plan")).toBeUndefined();
    await press("Write feedback");
    expect(env.form).toHaveBeenLastCalledWith({ kind: "feedback", plan: "mine" });
  });
});

describe("states", () => {
  it("has a button for the first plan", async () => {
    plans = [];
    await show();
    expect(words()).toContain("No plan yet");
    expect(subtitle()).toBe("");
    await press("New plan");
    expect(env.form).toHaveBeenCalledWith({ kind: "new" });
  });

  it("does not show a plan to a founder who is not the mentor: the server sends none", async () => {
    signIn("founder", "founder");
    plans = [];
    await show();
    expect(words()).toContain("No plan yet");
    expect(find("My plan")).toBeUndefined();
    expect(env.request.mock.calls.map(([path]) => path).sort()).toEqual([
      "/companies/c/growth/catalog",
      "/companies/c/growth/plans",
    ]);
  });

  it("says that it loads, that it failed, and tries again", async () => {
    const { plans: answer } = server;
    let release: () => void = () => {};
    server.plans = () => new Promise((_, refuse) => (release = () => refuse(new Error("No answer"))));
    await show();
    expect(find("Loading your plan")).toBeDefined();
    await act(async () => release());
    expect(words()).toContain("Your plan did not load");
    server.plans = answer;
    await press("Try again");
    expect(subtitle()).toBe("Lead a design review");
  });

  it("keeps the plan while it is read again, and says when that did not work", async () => {
    await show();
    let release: () => void = () => {};
    server.plan = () => new Promise((_, refuse) => (release = () => refuse(new Error("No answer"))));
    await wait(15_000);
    expect(find("Step 1, Review a system design")).toBeDefined();
    await act(async () => release());
    expect(find("Step 1, Review a system design")).toBeDefined();
    expect(words()).toContain("This may be old.");
  });

  it("drops everything of a plan that the server refuses now", async () => {
    await show();
    server.plan = refuses(404);
    await wait(15_000);
    expect(words()).toContain("This is not available any more.");
    expect(find("Step 1, Review a system design")).toBeUndefined();
    expect(subtitle()).toBe("");
    expect(find("Edit plan")).toBeUndefined();
  });

  it("shows nothing when the whole page is refused", async () => {
    server.plans = refuses(403);
    await show();
    expect(words()).toContain("You cannot open Development");
    expect(find("New plan")).toBeUndefined();
  });

  it("says why a plan cannot be made when the skills did not load", async () => {
    server.catalog = refuses(500);
    plans = [];
    await show();
    expect(words()).toContain("The list of skills did not load.");
    expect(find("New plan")).toBeUndefined();
    server.catalog = () => ({ pilots });
    await press("Load the list of skills again");
    expect(find("New plan")).toBeDefined();
  });
});
