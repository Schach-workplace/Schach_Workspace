// M11-T30.1: reading development plans, writing a plan and the feedback of the mentor. The server decides who may
// read a plan: only the person and the current mentor.
import { useEffect, useEffectEvent, useState } from "react";
import { developmentDraft, developmentSubmission, learningLines } from "../../../../shared/growth/drafts";
import type {
  DevelopmentCatalogResult,
  DevelopmentDetailResult,
  DevelopmentFields,
  DevelopmentListResult,
  DevelopmentMutationResult,
  DevelopmentPilot,
  DevelopmentPlan,
} from "../../../../shared/growth/types";
import { useExecutionMutation, useExecutionRead } from "../../execution";
import { useRamInput } from "../../ramInput";
import { notSavedWords, refusedForWords, type FormProblem } from "../knowledge/formAnswer";
import { useUnsavedForm } from "../shell/unsavedForm";
import { doneSteps, groupPlans } from "./developmentWords";

/** The form that is open over the page Development. */
export type DevelopmentForm = { kind: "new" } | { kind: "edit" | "feedback"; plan: string };

/** The server refuses more. */
export const MOST_SKILLS = 12;
export const MOST_STEPS = 20;

export type PlanField = "title" | "careerRole" | "competencyIds" | "objective" | "learningActions" | "confirmed";

/** What is missing, in the order of the form. */
export function planProblems(fields: DevelopmentFields, steps: number, confirmed: boolean): FormProblem<PlanField>[] {
  const problems: FormProblem<PlanField>[] = [];
  if (!fields.title.trim()) problems.push({ field: "title", note: "Title is missing", text: "Give the plan a title." });
  if (!fields.careerRole.trim())
    problems.push({ field: "careerRole", note: "Role is missing", text: "Write the role that you want." });
  if (!fields.competencyIds.length)
    problems.push({ field: "competencyIds", note: "Skills are missing", text: "Choose at least one skill." });
  if (fields.competencyIds.length > MOST_SKILLS)
    problems.push({ field: "competencyIds", note: "Too many skills", text: `Choose at most ${MOST_SKILLS} skills.` });
  if (!fields.objective.trim())
    problems.push({ field: "objective", note: "Goal is missing", text: "Write what you want to reach." });
  if (steps > MOST_STEPS)
    problems.push({
      field: "learningActions",
      note: "Too many steps",
      text: `Write at most ${MOST_STEPS} steps. You have ${steps}.`,
    });
  if (!confirmed)
    problems.push({ field: "confirmed", note: "1 check left", text: "Look who can read it, then tick the box." });
  return problems;
}

const READ_AGAIN = 15_000;

/** A changed mentor or new feedback shows without a push message, so the page asks again. */
function useReadAgain(read: () => void) {
  const again = useEffectEvent(read);
  useEffect(() => {
    const timer = setInterval(() => again(), READ_AGAIN);
    return () => clearInterval(timer);
  }, []);
}

export function useDevelopmentPlans() {
  const catalog = useExecutionRead<DevelopmentCatalogResult>("/growth/catalog");
  const list = useExecutionRead<DevelopmentListResult>("/growth/plans");
  useReadAgain(list.retry);
  const pilots = catalog.data?.pilots ?? [];
  // The ordinary refresh proves the access again and briefly withholds the catalog. An open form keeps the last
  // catalog of this mount (another company, person, policy or basis mounts again). A refusal takes it away.
  const [formPilots, setFormPilots] = useState<DevelopmentPilot[]>([]);
  if (pilots.length && pilots !== formPilots) setFormPilots(pilots);
  if (catalog.denied && formPilots.length) setFormPilots([]);
  return { catalog, list, pilots, formPilots };
}

/** One plan with its feedback and the rights of this person. "" reads nothing. */
export function useDevelopmentPlan(id: string) {
  const read = useExecutionRead<DevelopmentDetailResult>("/growth/plans/" + id, !!id);
  useReadAgain(() => {
    if (id) read.retry();
  });
  return read;
}

type Problem = "" | "failed" | "denied";
type Answer<T> = { key: string; data?: T; problem: Problem };

/**
 * Each new reading takes the data away until the answer is there. The page keeps the last answer meanwhile, or it
 * would blink every 15 seconds. A refusal takes everything away at once.
 */
function useLastAnswer<T>(read: { data?: T; denied?: boolean; error?: string }, key = ""): Answer<T> {
  const [kept, setKept] = useState<Answer<T>>({ key, problem: "" });
  const before: Answer<T> = kept.key === key ? kept : { key, problem: "" };
  const now: Answer<T> = read.data
    ? { key, data: read.data, problem: "" }
    : read.denied
      ? { key, problem: "denied" }
      : read.error
        ? { ...before, problem: "failed" }
        : before;
  if (now.key !== kept.key || now.data !== kept.data || now.problem !== kept.problem) setKept(now);
  return now;
}

/**
 * Everything that the page Development shows.
 *
 * @param chosen the plan that the person chose; "" or a plan that is gone: the newest own active plan
 */
export function useDevelopmentPage(chosen: string, me: string) {
  const { catalog, list, formPilots } = useDevelopmentPlans();
  const plans = useLastAnswer(list);
  const groups = plans.data ? groupPlans(plans.data.plans ?? [], me) : null;
  const all = groups ? [...groups.own, ...groups.others, ...groups.older] : [];
  const id = (all.find((plan) => plan.id === chosen) ?? groups?.own[0])?.id ?? "";
  const read = useDevelopmentPlan(id);
  const detail = useLastAnswer(read, id);
  const [asked, setAsked] = useState(false);
  if (asked && !list.loading && !(id && read.loading)) setAsked(false);
  return {
    plans,
    groups,
    id,
    detail,
    formPilots,
    catalogFailed: !!catalog.error && !catalog.denied && !formPilots.length,
    /** The person asked for a new reading, and the answer is not there yet. */
    asked,
    readAgain: () => {
      setAsked(true);
      list.retry();
      if (id) read.retry();
      if (catalog.error) catalog.retry();
    },
  };
}

export type PlanFormOptions = {
  plan?: DevelopmentPlan; // without it: a new plan
  pilots: DevelopmentPilot[];
  checking?: boolean; // the catalog is read again: nothing can be changed
  onCommitted?: (id: string) => void; // saved by the server. It also comes when the access changes with the mentor
  onSaved: (id: string) => void;
};

/**
 * The typed plan stays in the memory of the app with the version that it started from. After an unknown result the
 * same plan, readers and key are sent again, or the person discards it.
 */
export function usePlanForm({ plan: latestPlan, pilots, checking = false, onCommitted, onSaved }: PlanFormOptions) {
  const form = "$growth:" + (latestPlan?.id ?? "new") + ":edit";
  const [authored, setAuthored, retireAuthored] = useRamInput<{
    source: DevelopmentPlan | undefined;
    fields: DevelopmentFields;
    learning: string;
  }>(form, "boundDraft", () => ({
    source: latestPlan,
    fields: developmentDraft(pilots.find((p) => p.id === latestPlan?.pilot) ?? pilots[0], latestPlan),
    learning: latestPlan?.learningActions.join("\n") ?? "",
  }));
  const { source: plan, fields: draft, learning } = authored;
  const action = useExecutionMutation(form, plan ? ["/growth/plans/" + plan.id] : []);
  const { attempt } = action;
  const shown = developmentSubmission(draft, attempt);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const typed =
    learning !== (plan?.learningActions.join("\n") ?? "") ||
    JSON.stringify(draft) !==
      JSON.stringify(developmentDraft(pilots.find((p) => p.id === draft.pilot) ?? pilots[0], plan));
  const sent = useUnsavedForm(typed);
  const sending = action.busy || !!attempt;
  const steps = learningLines(learning);
  const limit = attempt
    ? ""
    : draft.competencyIds.length > MOST_SKILLS
      ? `Choose at most ${MOST_SKILLS} skills.`
      : steps.length > MOST_STEPS
        ? `Write at most ${MOST_STEPS} steps. You have ${steps.length}.`
        : "";

  // Every change, also another mentor, takes the check of the readers away: the form asks again
  const set = <K extends keyof DevelopmentFields>(key: K, value: DevelopmentFields[K]) => {
    if (sending) return;
    setConfirmed(false);
    setAuthored((d) => ({ ...d, fields: { ...d.fields, [key]: value } }));
  };

  async function send(values: DevelopmentFields) {
    try {
      setAuthored(authored);
      const { state, ...create } = values;
      const payload = attempt?.payload ?? (plan ? { ...create, state, expectedVersion: plan.version } : create);
      const result = await action.execute<DevelopmentMutationResult>(
        "/growth/plans" + (plan ? "/" + plan.id : ""),
        payload,
        plan ? "PATCH" : "POST",
        ({ id }) => {
          retireAuthored(authored);
          sent();
          onCommitted?.(id);
        },
      );
      retireAuthored(authored);
      onSaved(result.id);
    } catch (e) {
      if (refusedForWords(e)) action.abandon();
      setError(notSavedWords(e, "plan"));
    }
  }
  return {
    typed,
    problems: attempt ? [] : planProblems(draft, steps.length, confirmed),
    /** Another version is there: saving would be refused. */
    changed: !sending && !!plan && !!latestPlan && plan.version < latestPlan.version,
    plan,
    pilot: pilots.find((p) => p.id === shown.pilot)!,
    shown,
    learning: attempt ? shown.learningActions.join("\n") : learning,
    locked: action.busy || !!attempt || checking,
    busy: action.busy,
    unknown: !!attempt, // sent, but no answer came
    confirmed,
    toggleConfirmed: () => setConfirmed((v) => !v),
    limit,
    error,
    canSave:
      !action.busy &&
      (!!attempt ||
        (confirmed &&
          !limit &&
          !!shown.title.trim() &&
          !!shown.objective.trim() &&
          !!shown.careerRole.trim() &&
          !!shown.competencyIds.length)),
    set,
    toggleSkill: (id: string) =>
      set(
        "competencyIds",
        shown.competencyIds.includes(id)
          ? shown.competencyIds.filter((v) => v !== id)
          : [...shown.competencyIds, id],
      ),
    /** The role, the level and the skills belong to the area. Everything else that was typed stays. */
    choosePilot: (pilot: DevelopmentPilot) => {
      if (sending) return;
      setConfirmed(false);
      const { careerRole, careerLevel, competencyIds } = developmentDraft(pilot);
      setAuthored((d) => ({
        ...d,
        fields: { ...d.fields, pilot: pilot.id, careerRole, careerLevel, competencyIds },
      }));
    },
    setLearning: (words: string) => {
      if (sending) return;
      setConfirmed(false);
      setAuthored((d) => ({ ...d, learning: words }));
    },
    save: async () => {
      if (!attempt && (!confirmed || limit)) return;
      await send({ ...draft, learningActions: steps });
    },
    /** Archive or restore. It changes nothing else, so what was typed is not sent. */
    changeState: async (state: DevelopmentFields["state"]) => {
      if (plan && !sending) await send({ ...developmentDraft(pilots[0], plan), state });
    },
    /** Keeps the typed text and puts it on the newest version. */
    goOn: () => {
      setConfirmed(false);
      setError("");
      setAuthored((d) => ({ ...d, source: latestPlan }));
    },
    discard: () => {
      action.abandon();
      retireAuthored(authored);
      setConfirmed(false);
      setError("");
    },
  };
}

export type MentorFeedbackOptions = {
  plan: DevelopmentPlan;
  onCommitted?: (id: string) => void;
  onSaved: () => void;
};

/** The feedback belongs to the version of the plan that the mentor read. */
export function useMentorFeedback({ plan: latestPlan, onCommitted, onSaved }: MentorFeedbackOptions) {
  const form = "$growth:" + latestPlan.id + ":review";
  const action = useExecutionMutation(form, ["/growth/plans/" + latestPlan.id]);
  const [authored, setAuthored, retireAuthored] = useRamInput(form, "boundDraft", () => ({
    source: latestPlan,
    fields: { feedback: "", nextStep: "" },
  }));
  const { source: plan, fields: draft } = authored;
  const { attempt } = action;
  const shown = (attempt?.payload as typeof draft | undefined) ?? draft;
  const [error, setError] = useState("");
  const sent = useUnsavedForm(!!(draft.feedback || draft.nextStep));
  return {
    plan,
    shown,
    locked: action.busy || !!attempt,
    busy: action.busy,
    unknown: !!attempt,
    error,
    /** The person changed the plan after the mentor began: sending would be refused. */
    changed: !attempt && !action.busy && plan.version < latestPlan.version,
    goOn: () => {
      setError("");
      setAuthored((d) => ({ ...d, source: latestPlan }));
    },
    canSend: !action.busy && !!shown.feedback.trim() && !!shown.nextStep.trim(),
    set: (key: keyof typeof draft, words: string) =>
      setAuthored((d) => ({ ...d, fields: { ...d.fields, [key]: words } })),
    send: async () => {
      try {
        setAuthored(authored);
        await action.execute(
          "/growth/plans/" + plan.id + "/reviews",
          attempt?.payload ?? { ...draft, expectedVersion: plan.version },
          "POST",
          () => {
            retireAuthored(authored);
            sent();
            onCommitted?.(plan.id);
          },
        );
        retireAuthored(authored);
        onSaved();
      } catch (e) {
        if (refusedForWords(e)) action.abandon();
        setError(notSavedWords(e, "plan"));
      }
    },
    discard: () => {
      action.abandon();
      retireAuthored(authored);
      setError("");
    },
  };
}

/**
 * G-KNOW-B03: the finished steps. null: the server cannot save them, so the page shows no ticks and no bar.
 *
 * A tick is only a state, so a lost answer needs no second sending: the page reads the plan again and shows what the
 * server has.
 */
export function usePlanTicks(plan: DevelopmentPlan, onFailed: () => void) {
  const action = useExecutionMutation("$growth:" + plan.id + ":steps", ["/growth/plans/" + plan.id]);
  const [sent, setSent] = useState<{ version: number; done: boolean[] } | null>(null);
  const saved = doneSteps(plan);
  return {
    // The answer of the server can come before the newer plan is read
    done: saved && sent?.version === plan.version ? sent.done : saved,
    tick: async (step: number, on: boolean) => {
      if (!saved || action.busy) return;
      const done = saved.map((before, at) => (at === step ? on : before));
      let committed = false;
      setSent({ version: plan.version, done });
      try {
        await action.execute(
          "/growth/plans/" + plan.id,
          { expectedVersion: plan.version, learningDone: done },
          "PATCH",
          () => {
            committed = true;
          },
        );
      } catch {
        if (committed) return; // saved, but the access changed while the page read again
        action.abandon();
        setSent(null);
        onFailed();
      }
    },
  };
}
