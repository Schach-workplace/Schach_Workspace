// M10-T04.1: the alert settings of this phone in one company, and the pause of each company, as the server keeps them.
import type { DndState } from "../../../../../shared/communication/notifications";
import { client } from "../../../client";
import { loadNotificationCenter, setDnd } from "../../../notifications";

/** What one switch changes. A field that this server does not know is left out, and its row is hidden. */
export type PhoneSwitches = {
  muted?: boolean;
  mentionsOnly?: boolean;
  calls?: boolean;
  mentions?: boolean;
  meetings?: boolean;
  work?: boolean;
  sound?: boolean;
  showDetails?: boolean;
};
export type PhoneSwitch = keyof PhoneSwitches;
export type PhoneSettings = PhoneSwitches & { quietStart: string; quietEnd: string };

const SWITCHES: readonly PhoneSwitch[] = [
  "muted", "mentionsOnly", "calls", "mentions", "meetings", "work", "sound", "showDetails",
];
const clock = (value: unknown) => (typeof value === "string" ? value : "");

export function parsePhoneSettings(raw: unknown): PhoneSettings {
  const from = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const settings: PhoneSettings = { quietStart: clock(from.quietStart), quietEnd: clock(from.quietEnd) };
  for (const name of SWITCHES) {
    const value = from[name];
    if (typeof value === "boolean") settings[name] = value;
  }
  return settings;
}

const path = (company: string, device: string) =>
  `/companies/${encodeURIComponent(company)}/devices/${encodeURIComponent(device)}/preferences`;

/** Null: an older server cannot give the settings back, so nothing may be shown as On or Off. */
export async function loadPhoneSettings(company: string, device: string): Promise<PhoneSettings | null> {
  try {
    return parsePhoneSettings(await client.request<unknown>(path(company, device)));
  } catch (error) {
    if ([404, 405].includes((error as { status?: number } | null)?.status ?? 0)) return null;
    throw error;
  }
}

/** Only the fields that are given change on the server. */
export const savePhoneSettings = (
  company: string,
  device: string,
  change: PhoneSwitches | { timezone: string; quietStart: string; quietEnd: string },
) => client.request<unknown>(path(company, device), "POST", change);

export type Company = { id: string; name: string };
export type CompanyPause = Company & { dnd: DndState };

export const loadPauses = (companies: readonly Company[]): Promise<CompanyPause[]> =>
  Promise.all(
    companies.map(async ({ id, name }) => ({ id, name, dnd: (await loadNotificationCenter(id)).dnd })),
  );

export type PauseAnswer = { done: CompanyPause[]; failed: (Company & { error: unknown })[] };

/** "Pause everything" means every company of the person. One that fails does not stop the others. */
export async function savePause(companies: readonly Company[], paused: boolean, until?: string): Promise<PauseAnswer> {
  const answer: PauseAnswer = { done: [], failed: [] };
  await Promise.all(
    companies.map(async ({ id, name }) => {
      try {
        answer.done.push({ id, name, dnd: await setDnd(id, paused, until) });
      } catch (error) {
        answer.failed.push({ id, name, error });
      }
    }),
  );
  return answer;
}
