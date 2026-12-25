// @vitest-environment happy-dom
// U-KNOW-03: the plan form keeps the text and the limits, asks again after another mentor, and sends an unknown result
// again with the same words and the same key.
import { act, createElement, useLayoutEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import type { DevelopmentPilot, DevelopmentPlan } from "../../../../shared/growth/types";
import { clearAllDrafts } from "../../conversationDrafts";
import { groupPlans, planFacts, readersWords } from "./developmentWords";
import { MOST_SKILLS, MOST_STEPS, useMentorFeedback, usePlanForm } from "./useDevelopment";

const env = vi.hoisted(() => ({ w: {} as Record<string, unknown>, request: vi.fn(), typed: false, sent: vi.fn() }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {},
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed = typed;
    return env.sent;
  },
}));

const pilot: DevelopmentPilot = {
  id: "engineering",
  label: "Engineering",
  careerRoles: ["Learner"],
  levels: ["foundation", "practitioner", "advanced"],
  competencies: Array.from({ length: 14 }, (_, i) => ({ id: `s${i}`, label: `Skill ${i}` })),
  suggestedLearning: [],
  roleMeaning: "",
};
const plan: DevelopmentPlan = {
  id: "p",
  ownerId: "me",
  pilot: "engineering",
  title: "Lead a design review",
  careerRole: "Learner",
  careerLevel: "practitioner",
  competencyIds: ["s1"],
  objective: "Run two reviews",
  learningActions: ["Review a design"],
  evidenceNote: "",
  mentorId: "arjun",
  state: "active",
  version: 3,
  createdAt: "2026-12-01T08:00:00Z",
  updatedAt: "2026-12-01T08:00:00Z",
};

let root: Root;
let form: ReturnType<typeof usePlanForm>;
let feedback: ReturnType<typeof useMentorFeedback>;
const saved = vi.fn();
const committed = vi.fn();
function PlanForm({ plan: opened }: { plan?: DevelopmentPlan }) {
  const now = usePlanForm({ plan: opened, pilots: [pilot], onSaved: saved, onCommitted: committed });
  useLayoutEffect(() => {
    form = now;
  });
  return null;
}
function Feedback({ plan: opened = plan }: { plan?: DevelopmentPlan }) {
  const now = useMentorFeedback({ plan: opened, onSaved: () => saved(), onCommitted: committed });
  useLayoutEffect(() => {
    feedback = now;
  });
  return null;
}
async function open(page: ReactNode) {
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(page));
}
const openPlan = (opened?: DevelopmentPlan) => open(createElement(PlanForm, { plan: opened }));
const run = (action: () => unknown) => act(async () => void (await action()));
const bodies = () => env.request.mock.calls.map(([path, method, body]) => ({ path, method, body }));

async function fillNew() {
  await run(() => form.set("title", "Grow"));
  await run(() => form.set("objective", "Lead a handover"));
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.request.mockResolvedValue({ id: "p", version: 4 });
  env.w = {
    company: "co",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id: "me" } },
    refresh: async () => {},
    work: { me: { id: "me", role: "member" }, people: [] },
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearAllBusinessAttempts();
  clearAllDrafts();
});

describe("the plan form", () => {
  it("needs a title, a goal, a skill and the check of the readers", async () => {
    await openPlan();
    await fillNew();
    await run(() => form.toggleConfirmed());
    expect(form.canSave).toBe(false);
    await run(() => form.toggleSkill("s1"));
    expect(form.confirmed).toBe(false);
    expect(form.canSave).toBe(false);
    await run(() => form.save());
    expect(env.request).not.toHaveBeenCalled();

    await run(() => form.toggleConfirmed());
    expect(form.canSave).toBe(true);
    await run(() => form.save());
    expect(bodies()).toEqual([
      {
        path: "/companies/co/growth/plans",
        method: "POST",
        body: expect.objectContaining({ title: "Grow", competencyIds: ["s1"], retryKey: expect.any(String) }),
      },
    ]);
    // A new plan starts active, and the server refuses a state
    expect(bodies()[0].body).not.toHaveProperty("state");
    expect(committed).toHaveBeenCalledWith("p");
    expect(saved).toHaveBeenCalledWith("p");
    expect(env.sent).toHaveBeenCalledTimes(1);
  });

  it("takes at most 12 skills and 20 steps, and the text stays", async () => {
    await openPlan();
    await fillNew();
    for (let i = 0; i < MOST_SKILLS; i++) await run(() => form.toggleSkill(`s${i}`));
    const steps = Array.from({ length: MOST_STEPS }, (_, i) => `Step ${i}`).join("\n");
    await run(() => form.setLearning(steps));
    await run(() => form.toggleConfirmed());
    expect([form.limit, form.canSave]).toEqual(["", true]);

    await run(() => form.setLearning(steps + "\nOne more"));
    await run(() => form.toggleConfirmed());
    expect([form.limit, form.canSave]).toEqual(["Write at most 20 steps. You have 21.", false]);
    await run(() => form.save());
    expect(env.request).not.toHaveBeenCalled();
    expect(form.learning).toBe(steps + "\nOne more");

    await run(() => form.setLearning(steps));
    await run(() => form.toggleSkill("s12"));
    await run(() => form.toggleConfirmed());
    expect([form.limit, form.canSave]).toEqual(["Choose at most 12 skills.", false]);
    expect(form.shown.title).toBe("Grow");
  });

  it("asks again after another mentor", async () => {
    await openPlan(plan);
    expect(env.typed).toBe(false);
    await run(() => form.toggleConfirmed());
    expect(form.canSave).toBe(true);
    await run(() => form.set("mentorId", "priya"));
    expect([form.confirmed, form.canSave]).toEqual([false, false]);
    expect(env.typed).toBe(true);
    await run(() => form.toggleConfirmed());
    await run(() => form.save());
    expect(bodies()[0]).toMatchObject({
      path: "/companies/co/growth/plans/p",
      method: "PATCH",
      body: { mentorId: "priya", state: "active", expectedVersion: 3 },
    });
  });

  it("keeps the words when the form closes and opens again", async () => {
    await openPlan(plan);
    await run(() => form.setLearning("Typed on the way\n"));
    await act(async () => root.unmount());
    await openPlan({ ...plan, version: 4, learningActions: ["From somewhere else"] });
    expect(form.learning).toBe("Typed on the way\n");
    expect(form.plan?.version).toBe(3);
  });

  it("sends the same plan with the same key after an unknown result, or discards it", async () => {
    env.request.mockRejectedValue(new Error("No answer"));
    await openPlan(plan);
    await run(() => form.set("title", "New title"));
    await run(() => form.toggleConfirmed());
    await run(() => form.save());
    expect(form).toMatchObject({ unknown: true, locked: true, canSave: true });
    expect(form.error).not.toBe("");
    expect(saved).not.toHaveBeenCalled();
    await run(() => form.save());
    expect(bodies()).toHaveLength(2);
    expect(bodies()[1]).toEqual(bodies()[0]);

    await run(() => form.discard());
    expect(form).toMatchObject({ unknown: false, confirmed: false, locked: false });
    expect(form.shown.title).toBe("Lead a design review");
    expect(bodies()).toHaveLength(2);
  });
});

describe("the feedback of the mentor", () => {
  it("needs both texts and belongs to the version that was read", async () => {
    await open(createElement(Feedback));
    await run(() => feedback.set("feedback", "Clear questions"));
    expect(feedback.canSend).toBe(false);
    await run(() => feedback.set("nextStep", "Lead the next one"));
    expect(feedback.canSend).toBe(true);
    await run(() => feedback.send());
    expect(bodies()).toEqual([
      {
        path: "/companies/co/growth/plans/p/reviews",
        method: "POST",
        body: {
          feedback: "Clear questions",
          nextStep: "Lead the next one",
          expectedVersion: 3,
          retryKey: expect.any(String),
        },
      },
    ]);
    expect(committed).toHaveBeenCalledWith("p");
    expect(saved).toHaveBeenCalledTimes(1);
    expect(env.sent).toHaveBeenCalledTimes(1);
    expect(feedback.shown).toEqual({ feedback: "", nextStep: "" });
  });
});

describe("a form that closes and opens again, while the plan got a newer version", () => {
  const newer = {
    ...plan,
    version: 4,
    title: "Their title",
    objective: "Their goal",
    learningActions: ["Their step"],
    mentorId: "priya",
  };
  const reopen = async (page: () => Promise<void>) => {
    await act(async () => root.unmount());
    await page();
  };
  const openFeedback = (opened: DevelopmentPlan) => open(createElement(Feedback, { plan: opened }));

  it.each(["send again", "discard"])("keeps the plan and its version, then: %s", async (way) => {
    env.request.mockRejectedValueOnce(new Error("No answer"));
    await openPlan(plan);
    await run(() => form.setLearning("My step\n"));
    await reopen(() => openPlan(newer));
    expect(form).toMatchObject({ changed: true, confirmed: false, learning: "My step\n" });
    await run(() => form.toggleConfirmed());
    await run(() => form.save());
    expect(bodies()[0]).toMatchObject({
      path: "/companies/co/growth/plans/p",
      method: "PATCH",
      body: { learningActions: ["My step"], objective: "Run two reviews", mentorId: "arjun", expectedVersion: 3 },
    });

    await reopen(() => openPlan(newer));
    expect(form).toMatchObject({ unknown: true, locked: true, learning: "My step" });
    if (way === "send again") {
      await run(() => form.save());
      expect(bodies()).toHaveLength(2);
      expect(bodies()[1]).toEqual(bodies()[0]);
      expect(form.learning).toBe("Their step");
      return;
    }
    await run(() => form.discard());
    expect(bodies()).toHaveLength(1);
    expect(form).toMatchObject({ unknown: false, locked: false, changed: false, learning: "Their step" });
    await run(() => form.toggleConfirmed());
    await run(() => form.save());
    expect(bodies()[1].body.expectedVersion).toBe(4);
    expect(bodies()[1].body.retryKey).not.toBe(bodies()[0].body.retryKey);
  });

  it.each(["send again", "discard"])("keeps the feedback and the plan that was read, then: %s", async (way) => {
    env.request.mockRejectedValueOnce(new Error("No answer"));
    await openFeedback(plan);
    expect(env.typed).toBe(false);
    await run(() => feedback.set("feedback", "Clear questions"));
    expect(env.typed).toBe(true);
    await reopen(() => openFeedback(newer));
    expect(feedback).toMatchObject({ changed: true, shown: { feedback: "Clear questions" } });
    expect(feedback.plan).toMatchObject({ version: 3, objective: "Run two reviews", mentorId: "arjun" });
    await run(() => feedback.set("nextStep", "Lead the next one"));
    await run(() => feedback.send());
    expect(bodies()[0]).toMatchObject({
      path: "/companies/co/growth/plans/p/reviews",
      body: { feedback: "Clear questions", expectedVersion: 3 },
    });

    await reopen(() => openFeedback(newer));
    expect(feedback).toMatchObject({ unknown: true, locked: true });
    expect(feedback.plan.version).toBe(3);
    if (way === "send again") {
      await run(() => feedback.send());
      expect(bodies()).toHaveLength(2);
      expect(bodies()[1]).toEqual(bodies()[0]);
      expect(feedback.shown).toEqual({ feedback: "", nextStep: "" });
      expect(feedback.plan.version).toBe(4);
      return;
    }
    await run(() => feedback.discard());
    expect(bodies()).toHaveLength(1);
    expect(feedback).toMatchObject({ unknown: false, locked: false, shown: { feedback: "", nextStep: "" } });
    expect(feedback.plan.version).toBe(4);
    await run(() => feedback.set("feedback", "Better"));
    await run(() => feedback.set("nextStep", "Go on"));
    await run(() => feedback.send());
    expect(bodies()[1].body.expectedVersion).toBe(4);
    expect(bodies()[1].body.retryKey).not.toBe(bodies()[0].body.retryKey);
  });
});

describe("the words", () => {
  it("puts own active plans first, the newest at the top, and archived ones apart", () => {
    const plans = [
      plan,
      { ...plan, id: "new", createdAt: "2026-12-20T08:00:00Z" },
      { ...plan, id: "meera", ownerId: "meera" },
      { ...plan, id: "old", state: "archived" as const },
    ];
    const groups = groupPlans(plans, "me");
    expect(groups.own.map(({ id }) => id)).toEqual(["new", "p"]);
    expect(groups.others.map(({ id }) => id)).toEqual(["meera"]);
    expect(groups.older.map(({ id }) => id)).toEqual(["old"]);
  });

  it("names who can read the plan", () => {
    expect(readersWords(plan, "me", "Me")).toBe("Only you and your mentor can read this.");
    expect(readersWords({ ...plan, mentorId: "" }, "me", "Me")).toBe("Only you can read this.");
    expect(readersWords(plan, "arjun", "Meera Iyer")).toBe("Only you and Meera Iyer can read this.");
  });

  it("shows the names of the skills, and the ID of one that the catalog does not have", () => {
    const facts = planFacts(
      { plan: { ...plan, competencyIds: ["s1", "gone"] }, reviews: [], canEdit: true, canReview: false },
      [pilot],
    );
    expect(facts).toContainEqual({ label: "Skills", value: "Skill 1, gone" });
    expect(facts).toContainEqual({ label: "Level", value: "Practised" });
    expect(facts).toContainEqual({ label: "Proof of work", value: "Nothing written yet" });
  });
});
