// M11-T30.2: which plan stands where on the page Development, and its words. Pure.
import type {
  DevelopmentDetailResult,
  DevelopmentPilot,
  DevelopmentPlan,
  DevelopmentReview,
} from "../../../../shared/growth/types";

const LEVEL: Record<string, string> = { foundation: "Start", practitioner: "Practised", advanced: "Advanced" };
const AREA: Record<string, string> = { engineering: "Engineering", office: "Office", field: "Site" };

/** A level or an area of a newer server keeps its own word. */
export const levelWord = (level: string) => LEVEL[level] ?? level;
export const areaWord = (area: string) => AREA[area] ?? area;

/** Which steps are finished. null: this server does not save it, or it does not fit to the steps. */
export function doneSteps(plan: DevelopmentPlan & { learningDone?: unknown }): boolean[] | null {
  const { learningDone, learningActions } = plan;
  return Array.isArray(learningDone) && !!learningDone.length && learningDone.length === learningActions.length
    ? learningDone.map((done) => done === true)
    : null;
}

export type PlanGroups = {
  own: DevelopmentPlan[]; // active, the newest first
  others: DevelopmentPlan[]; // active plans of the people whom this person mentors
  older: DevelopmentPlan[]; // archived, own ones and those of others
};

export function groupPlans(plans: readonly DevelopmentPlan[], me: string): PlanGroups {
  const newest = [...plans].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  const active = newest.filter(({ state }) => state !== "archived");
  return {
    own: active.filter(({ ownerId }) => ownerId === me),
    others: active.filter(({ ownerId }) => ownerId !== me),
    older: newest.filter(({ state }) => state === "archived"),
  };
}

/** Who can read a plan. Nobody else can, also not the founder (G-KNOW-C17). */
export function readersWords(plan: Pick<DevelopmentPlan, "ownerId" | "mentorId">, me: string, owner: string): string {
  if (plan.ownerId !== me) return `Only you and ${owner} can read this.`;
  return plan.mentorId ? "Only you and your mentor can read this." : "Only you can read this.";
}

export const newestFirst = (reviews: readonly DevelopmentReview[]) =>
  [...reviews].sort((a, b) => b.planVersion - a.planVersion);

export type PlanFact = { label: string; value: string };

/** The part "About this plan". The catalog has the names of the skills; without it their IDs show. */
export function planFacts({ plan }: DevelopmentDetailResult, pilots: readonly DevelopmentPilot[]): PlanFact[] {
  const skills = pilots.flatMap(({ competencies }) => competencies);
  return [
    { label: "Goal", value: plan.objective },
    { label: "Area", value: areaWord(plan.pilot) },
    { label: "Role", value: plan.careerRole },
    { label: "Level", value: levelWord(plan.careerLevel) },
    {
      label: "Skills",
      value: plan.competencyIds.map((id) => skills.find((skill) => skill.id === id)?.label ?? id).join(", "),
    },
    { label: "Proof of work", value: plan.evidenceNote.trim() || "Nothing written yet" },
  ];
}
