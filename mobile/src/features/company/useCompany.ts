// M11-T08.1: what can be done with a company: change its details and logo, add one, and run the repeating tasks now.
// Without a look, so Company settings and the form for the details (CompanyEditScreen) share it.
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { companyLogoPath } from "../../../../shared/companySettings";
import { authorizeCompanyLogoFile, companyFileIntent } from "../../capture";
import { client } from "../../client";
import { canAdmin } from "../../taskCollaboration";
import type { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkCompany } from "../shell/workspaceTypes";

type Workspace = ReturnType<typeof useWorkspace>;
/** An older server sends no version. Then nothing is compared. */
export type VersionedCompany = WorkCompany & { version?: number };

// --- The form -------------------------------------------------------------------------------------------

export function companyFields(company: WorkCompany, name = "") {
  return {
    name: company.name ?? name,
    slug: company.slug ?? "",
    industry: company.industry ?? "",
    color: company.color ?? "#F97316", // the first colour of the server: data of the company, not of the design. check-ui-ok
    timezone: company.timezone,
    currency: company.currency,
    fiscalYearStartMonth: company.fiscalYearStartMonth ?? 4,
  };
}
export type CompanyValues = ReturnType<typeof companyFields>;
export type CompanyField = keyof CompanyValues;

/** Only what the person changed, so that a save never writes over the work of another person. A new company needs all. */
export function companyChanges(values: CompanyValues, initial: CompanyValues, create: boolean) {
  const clean = { ...values, name: values.name.trim(), slug: values.slug.trim() };
  const entries = Object.entries(clean) as [CompanyField, string | number][];
  return Object.fromEntries(entries.filter(([key, value]) => create || value !== initial[key]));
}

/** The company changed while the form was open: what the person typed stays, the rest gets the newest value. */
export function withNewest(values: CompanyValues, initial: CompanyValues, newest: CompanyValues): CompanyValues {
  const typed = Object.entries(values).filter(([key, value]) => value !== initial[key as CompanyField]);
  return { ...newest, ...Object.fromEntries(typed) };
}

/** The text under each field that is not right. Empty: it can be saved. */
export function companyProblems({ name, slug, color }: CompanyValues): Partial<Record<CompanyField, string>> {
  return {
    ...(name.trim() ? {} : { name: "Type the name of the company." }),
    ...(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim())
      ? {}
      : { slug: "Use small letters, digits and single hyphens, for example my-company." }),
    ...(/^#[0-9a-f]{6}$/i.test(color) ? {} : { color: "Use # and six letters or digits." }),
  };
}

export type CompanyProblem = { text: string; field?: CompanyField };
export const CHANGED_BY_OTHERS = "Somebody else changed the company meanwhile. Check the details, then save again.";

const isConflict = (error: unknown) => (error as { code?: unknown } | null)?.code === "version_conflict";

/** What the server said, and the field that it is about. */
export function companyProblem(error: unknown, otherwise = "The company details were not saved."): CompanyProblem {
  if (isConflict(error)) return { text: CHANGED_BY_OTHERS };
  const text = (error instanceof Error && error.message.trim()) || otherwise;
  if (/slug is already in use/i.test(text))
    return { text: "Another company has this short name already. Choose another one.", field: "slug" };
  return { text };
}

// --- What the server does -------------------------------------------------------------------------------

/** stopped: another action still runs, or the access changed meanwhile. Then nobody is told. */
export type Outcome<T> = { state: "done"; value: T } | { state: "failed"; error: unknown } | { state: "stopped" };
type Current = () => boolean;

export type RunResult = { created?: number; reminders?: number };
const count = (number: number, one: string) => `${number} ${one}${number === 1 ? "" : "s"}`;
/** "2 tasks made, 1 reminder handled": the real numbers of the server, also when nothing was due. */
export const runWords = ({ created = 0, reminders = 0 }: RunResult) =>
  `${count(created, "task")} made, ${count(reminders, "reminder")} handled.`;

export type CompanySave = {
  create: boolean;
  /** companyChanges() */
  changes: Record<string, string | number>;
  /** The version that the form was opened with. */
  version?: number;
  /** The server has saved it. The new values are not loaded yet. */
  onSaved: () => void;
};

/** One action at a time. The caller gives its workspace, so that the old page and the new ones can use it. */
export function useCompany(w: Workspace) {
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const path = `/companies/${encodeURIComponent(w.company)}`;

  async function run<T>(action: (current: Current) => Promise<T>): Promise<Outcome<T>> {
    if (!alive.current || pending.current || !w.foreground || !w.session) return { state: "stopped" };
    pending.current = true;
    setBusy(true);
    const { generation } = client;
    const current = () => alive.current && client.generation === generation;
    try {
      const value = await action(current);
      return current() ? { state: "done", value } : { state: "stopped" };
    } catch (error) {
      return current() ? { state: "failed", error } : { state: "stopped" };
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  /** It is saved. When the new values do not load now, the next beat of the app brings them. */
  const load = (reading: () => Promise<unknown>) => reading().catch(() => undefined);

  return {
    busy,
    async save({ create, changes, version, onSaved }: CompanySave): Promise<Outcome<void>> {
      const outcome = await run(async (current) => {
        const body = create || version === undefined ? changes : { ...changes, expectedVersion: version };
        await client.request(create ? "/companies" : path, create ? "POST" : "PATCH", body);
        if (!current()) return;
        onSaved();
        await load(() => w.reloadSession());
        if (current() && !create) await load(() => w.refresh());
      });
      if (outcome.state === "failed" && isConflict(outcome.error)) await load(() => w.refresh());
      return outcome;
    },
    removeLogo: () =>
      run(async (current) => {
        await client.request(companyLogoPath(w.company), "DELETE");
        if (current()) await load(() => w.refresh());
      }),
    /** Makes the repeating tasks that are due and sends the reminders, without waiting for the clock of the server. */
    runNow: () =>
      run(async (current) => {
        const result = await client.request<RunResult>(`${path}/automations/run`, "POST", {});
        if (current()) await load(() => w.refresh());
        return result;
      }),
  };
}

// --- The logo -------------------------------------------------------------------------------------------

export const LOGO_TYPES = ["image/png", "image/jpeg"];
const LOGO_BYTES = 2 * 1024 * 1024;
/** Said before anything is sent. The server checks the kind and the 2,048 pixels itself. */
export const logoProblem = (bytes: number | null | undefined) =>
  !bytes || bytes > LOGO_BYTES ? "Choose a logo file of 2 MB or less." : "";

/**
 * Use it in the part of the page that stays while the phone shows its files: the app is in the background then, and
 * the parts with company data go away.
 */
export function useCompanyLogo(w: Workspace) {
  const latest = useRef(w);
  const picking = useRef(false);
  const alive = useRef(false);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    latest.current = w;
  }, [w]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function choose(): Promise<Outcome<void>> {
    if (picking.current || !w.session || !w.foreground || !w.work || !canAdmin(w.work)) return { state: "stopped" };
    const intent = companyFileIntent(client.endpoint, w.company, w.session.user.id, w.policyEpoch);
    const current = () => alive.current && latest.current.company === intent.companyId;
    picking.current = true;
    setBusy(true);
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: LOGO_TYPES, copyToCacheDirectory: true });
      if (picked.canceled) return { state: "stopped" };
      const [asset] = picked.assets;
      const file = asset.file ?? new File(asset.uri);
      try {
        const problem = logoProblem(file.size);
        if (problem) throw Error(problem);
        await authorizeCompanyLogoFile(intent);
        if (!alive.current) return { state: "stopped" };
        await client.appendFile(companyLogoPath(intent.companyId), file, asset.name, "PUT");
        if (current()) await latest.current.refresh();
      } finally {
        // The phone made a copy for the app
        if (file instanceof File && file.uri.startsWith(Paths.cache.uri) && file.exists) file.delete();
      }
      return current() ? { state: "done", value: undefined } : { state: "stopped" };
    } catch (error) {
      return current() ? { state: "failed", error } : { state: "stopped" };
    } finally {
      picking.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return { busy, choose };
}
