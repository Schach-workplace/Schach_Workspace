// M6-T08.1: one saved report and when it is sent. No look. The logic comes from src/SavedReports.tsx: what was sent and
// got no answer is sent again as it was, and what was typed goes away when the server refuses the report.
import { useEffect, useEffectEvent, useState } from "react";
import type {
  ReportSchedule,
  ReportScheduleCommit,
  SavedConfiguration,
  SavedDefinition,
} from "../../../../shared/reports/types";
import { useExecutionMutation, useExecutionRead } from "../../execution";
import { useRamInput } from "../../ramInput";
import { useUnsavedForm } from "../shell/unsavedForm";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { UNSURE } from "./copyWords";
import { savedErrorText } from "./savedWords";

export type SendPlan = { on: boolean } & Pick<ReportSchedule, "weekdays" | "localMinute" | "scheduleZone">;
export type SavedReportForm = { config: SavedConfiguration; send: SendPlan };
export type SavedReportAnswer = { definition: SavedDefinition; schedule: ReportSchedule | null };
export type SavedMissing = { field: "name" | "dates" | "people" | "days"; text: string };

// What was typed, and the version of the report that it belongs to
type Draft = { made: string; version: number; scheduleVersion: number; form: SavedReportForm };
type Named = { id: string; name: string };
type State = SavedDefinition["state"];

const configKey = (c: SavedConfiguration) =>
  JSON.stringify([
    c.name, c.periodRule, c.from, c.to, c.timezonePolicy, c.reportZone,
    c.filters.ownerId, c.filters.departmentId, c.filters.projectId, c.recipientIds,
  ]);
const sendKey = (s: SendPlan) => (s.on ? JSON.stringify([s.weekdays, s.localMinute, s.scheduleZone]) : "off");
const formKey = ({ config, send }: SavedReportForm) => configKey(config) + sendKey(send);

function planOf(schedule: ReportSchedule | null | undefined, zone: string): SendPlan {
  if (!schedule?.id) return { on: false, weekdays: [1], localMinute: "09:00", scheduleZone: zone };
  const { state, weekdays, localMinute, scheduleZone } = schedule;
  return { on: state === "active", weekdays, localMinute, scheduleZone };
}

function missingIn({ config, send }: SavedReportForm, state: State): SavedMissing | null {
  if (!config.name.trim()) return { field: "name", text: "Give the report a name." };
  if (config.periodRule === "fixed" && config.from > config.to)
    return { field: "dates", text: "The last day is before the first day." };
  if (!config.recipientIds.length) return { field: "people", text: "Choose who gets the report." };
  if (config.recipientIds.length > 100) return { field: "people", text: "Choose 100 people or fewer." };
  if (state === "active" && send.on && !send.weekdays.length) return { field: "days", text: "Choose a day." };
  return null;
}

/** Runs one request. A clear no is not sent again. After a yes, later trouble does not count. */
async function step(action: { abandon: () => void }, run: (done: () => void) => Promise<unknown>) {
  let made = false;
  try {
    await run(() => {
      made = true;
    });
  } catch (problem) {
    if (made) return;
    if (savedErrorText(problem)) action.abandon();
    throw problem;
  }
}

/** @param id "" for a new one */
export function useSavedReport(id: string) {
  const w = useWorkspace();
  const zone = w.work?.company.timezone || "Asia/Kolkata";
  const form = `$report-definition:${id || "new"}`;
  const [draft, setDraft] = useRamInput<Draft | null>(form, "draft", null);
  const target = id || draft?.made || "";
  const address = `/reports/definitions/${encodeURIComponent(target || "none")}`;
  const sources = target ? [address] : [];
  const read = useExecutionRead<SavedReportAnswer>(address, !!target);
  const people = useExecutionRead<{ recipients: Named[] }>("/reports/definitions/recipients");
  const projects = useExecutionRead<{ projects: Named[] }>("/projects");

  const saving = useExecutionMutation(form, sources);
  const scheduling = useExecutionMutation(`${form}:schedule`, sources);
  const turning = useExecutionMutation(`${form}:state`, sources);
  const making = useExecutionMutation(`${form}:generate`, sources);

  // The report stays while it is read again, but only for the same person, company and rights
  const rights = [w.company, w.session?.user.id, w.work?.readBasis, w.policyEpoch, w.recordEpoch, target].join(":");
  const [kept, setKept] = useState<{ rights: string; answer: SavedReportAnswer } | null>(null);
  if (read.data && kept?.answer !== read.data) setKept({ rights, answer: read.data });
  if (read.error && kept) setKept(null);
  const live = w.foreground && !!w.work;
  const answer = !live || read.error ? undefined : (read.data ?? (kept?.rights === rights ? kept.answer : undefined));
  const state: State = answer?.definition.state ?? "active";
  const refused = !!(read.denied || people.denied || state === "deleted");
  const known = answer && {
    version: answer.definition.version,
    scheduleVersion: answer.schedule?.id ? answer.schedule.version : 0,
    form: { config: answer.definition.configuration, send: planOf(answer.schedule, zone) },
  };

  const start: SavedReportForm = {
    config: {
      name: "",
      basis: "task_history_v1",
      filters: { ownerId: "", departmentId: "", projectId: "" },
      periodRule: "previous_month",
      from: "",
      to: "",
      timezonePolicy: "company_at_resolution",
      reportZone: "",
      recipientIds: [w.session?.user.id ?? ""],
    },
    send: planOf(null, zone),
  };
  const value = refused || !live ? undefined : (draft?.form ?? known?.form ?? (id ? undefined : start));
  const before = known?.form ?? (target ? undefined : start);
  const typed = !refused && !!draft && (!before || formKey(draft.form) !== formKey(before));
  const sent = useUnsavedForm(typed);

  const waiting = !!(saving.attempt || scheduling.attempt); // sent, but no answer came
  const changed =
    !!draft && !!known && !waiting && (known.version > draft.version || known.scheduleVersion > draft.scheduleVersion);
  const ready = live && !!people.ready && (!target || !!read.ready);

  const [working, setWorking] = useState<"save" | "make" | State | null>(null);
  const [error, setError] = useState("");
  const [missing, setMissing] = useState<SavedMissing | null>(null);

  const forget = useEffectEvent(() => {
    setDraft(null);
    for (const action of [saving, scheduling, turning, making]) action.abandon();
  });
  useEffect(() => {
    if (refused) forget();
  }, [refused]);

  const base = (): Draft | null =>
    draft ??
    (value
      ? { made: "", version: known?.version ?? 0, scheduleVersion: known?.scheduleVersion ?? 0, form: value }
      : null);
  function edit(patch: Partial<SavedReportForm>) {
    const from = base();
    if (!from) return;
    setMissing(null);
    setError("");
    setDraft({ ...from, form: { ...from.form, ...patch } });
  }

  async function run(kind: NonNullable<typeof working>, work: () => Promise<void>): Promise<boolean> {
    if (working) return false;
    setError("");
    if (!ready) {
      setError("We are still checking the report. Try again in a moment.");
      return false;
    }
    setWorking(kind);
    try {
      await work();
      return true;
    } catch (problem) {
      setError(savedErrorText(problem) ?? UNSURE);
      return false;
    } finally {
      setWorking(null);
    }
  }

  /** true: the report, and when it is sent, are saved. */
  async function save(): Promise<boolean> {
    const from = base();
    if (!from || changed) return false;
    const lack = missingIn(from.form, state);
    setMissing(lack);
    if (lack) return false;
    const { send } = from.form;
    const config = { ...from.form.config, name: from.form.config.name.trim() };
    const done = await run("save", async () => {
      let now = {
        id: target,
        version: from.version,
        scheduleVersion: from.scheduleVersion,
        config: known ? configKey(known.form.config) : "",
        send: known ? sendKey(known.form.send) : "off",
      };
      const keep = () =>
        setDraft({
          form: from.form,
          made: id ? "" : now.id,
          version: now.version,
          scheduleVersion: now.scheduleVersion,
        });
      const sendConfig = (payload: Record<string, unknown>) =>
        step(saving, (yes) =>
          saving.execute<{ definition: SavedDefinition }>(
            now.id ? `/reports/definitions/${encodeURIComponent(now.id)}` : "/reports/definitions",
            payload,
            now.id ? "PATCH" : "POST",
            ({ definition }) => {
              yes();
              now = {
                ...now,
                id: definition.id,
                version: definition.version,
                config: configKey(payload.configuration as SavedConfiguration),
                send: "off", // the server stops the sending with every change of the report
              };
              keep();
            },
          ),
        );
      const sendPlan = (payload: Record<string, unknown>) =>
        step(scheduling, (yes) =>
          scheduling.execute<{ definition: SavedDefinition; schedule: ReportScheduleCommit }>(
            `/reports/definitions/${encodeURIComponent(now.id)}/schedule`,
            payload,
            "PATCH",
            ({ definition, schedule }) => {
              yes();
              const { weekdays, localMinute, scheduleZone } = schedule;
              now = {
                ...now,
                version: definition.version,
                scheduleVersion: schedule.version,
                send: sendKey({ on: schedule.state === "active", weekdays, localMinute, scheduleZone }),
              };
              keep();
            },
          ),
        );

      if (saving.attempt) await sendConfig(saving.attempt.payload);
      if (scheduling.attempt && now.id) await sendPlan(scheduling.attempt.payload);
      if (now.config !== configKey(config))
        await sendConfig(
          now.id ? { expectedVersion: now.version, configuration: config, state } : { configuration: config },
        );
      if (state === "active" && now.send !== sendKey(send)) {
        const { on, weekdays, localMinute, scheduleZone } = send;
        await sendPlan({
          weekdays: weekdays.length ? weekdays : [1], // the server wants a day, also to stop the sending
          localMinute,
          scheduleZone,
          expectedDefinitionVersion: now.version,
          expectedScheduleVersion: now.scheduleVersion,
          state: on ? "active" : "paused",
        });
      }
    });
    if (done) {
      sent();
      setDraft(null);
    }
    return done;
  }

  /** Pause, go on or delete. It sends the report as the server has it, not what is typed now. */
  async function turn(next: State): Promise<boolean> {
    if (!known) return false;
    const { config } = known.form;
    // The server takes nothing while somebody in the list has left
    const here = config.recipientIds.filter((one) => people.data?.recipients.some((person) => person.id === one));
    const again = turning.attempt?.payload.state === next ? turning.attempt.payload : undefined;
    if (!again) turning.abandon();
    const done = await run(next, () =>
      step(turning, (yes) =>
        turning.execute<{ definition: SavedDefinition }>(
          address,
          again ?? {
            expectedVersion: known.version,
            configuration: { ...config, recipientIds: here.length ? here : [w.session?.user.id ?? ""] },
            state: next,
          },
          "PATCH",
          ({ definition }) => {
            yes();
            if (next === "deleted") {
              sent();
              setDraft(null);
            } else if (draft) setDraft({ ...draft, version: definition.version });
          },
        ),
      ),
    );
    return done;
  }

  /** Makes a fixed copy now. The answer is its ID, or "" when it did not work. */
  async function make(): Promise<string> {
    let copy = "";
    if (known)
      await run("make", () =>
        step(making, (yes) =>
          making.execute<{ snapshotId: string }>(
            `${address}/generate`,
            making.attempt?.payload ?? { expectedVersion: known.version },
            "POST",
            ({ snapshotId }) => {
              yes();
              copy = snapshotId;
            },
          ),
        ),
      );
    return copy;
  }

  const recipients = people.data?.recipients;
  return {
    zone,
    value,
    schedule: answer?.schedule,
    /** The server has this report. */
    exists: !!answer,
    paused: state === "paused",
    refused,
    failed: !refused && !value && !!read.error,
    typed,
    changed,
    error: error || (waiting && !working ? UNSURE : ""),
    missing,
    working,
    recipients: recipients ?? [],
    peopleFailed: !!people.error && !people.denied,
    left: recipients && value ? value.config.recipientIds.filter((one) => !recipients.some((p) => p.id === one)) : [],
    projects: projects.data?.projects ?? [],
    setConfig: (patch: Partial<SavedConfiguration>) => value && edit({ config: { ...value.config, ...patch } }),
    setSend: (patch: Partial<SendPlan>) => value && edit({ send: { ...value.send, ...patch } }),
    save,
    turn,
    make,
    /** Takes the report of the server instead of what is typed. */
    loadAgain() {
      saving.abandon();
      scheduling.abandon();
      setDraft(null);
      setMissing(null);
      setError("");
      read.retry();
    },
    reload() {
      read.retry();
      people.retry();
    },
  };
}
export type SavedReportState = ReturnType<typeof useSavedReport>;
