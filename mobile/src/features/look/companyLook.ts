// The app takes the look of the open company (owner, 1 January 2027). This file is the only place that decides
// which look a company has. docs/superpowers/specs/2027-01-01-company-look-design.md
import { setSplashLook } from "./splashLook";
import { phoneValues, type PhoneValues } from "../shell/lastCompany";
import { isNewInstall } from "../../newInstall";

export type CompanyLook = "schach" | "karotrip";
type Named = { name?: string; slug?: string };

export const LOOK_NAMES: Record<CompanyLook, string> = { schach: "Schach Engineers", karotrip: "KaroTrip" };

const letters = (words?: string) => (words ?? "").toLowerCase().replace(/[^a-z]/g, "");

/**
 * The company's own look, or null when it has none. The name counts too: the short name can be changed, and the
 * first company of a server begins with the short name "workspace".
 */
export function ownLook({ name, slug }: Named): CompanyLook | null {
  const starts = (word: string) => letters(name).startsWith(word) || letters(slug).startsWith(word);
  if (starts("karotrip")) return "karotrip";
  return starts("schach") ? "schach" : null;
}

/** The look of the app in this company. A company without its own look keeps the one the app always had. */
export const lookOf = (company: Named): CompanyLook => ownLook(company) ?? "schach";

/** The look for the next start. No person and no ID, because the opening runs before anybody is known. */
export const LOOK_KEY = "schach.look";

export async function readLook(values: PhoneValues = phoneValues): Promise<CompanyLook | null> {
  if (await isNewInstall()) return null; // kept from before the app was deleted
  const kept = await values.get(LOOK_KEY).catch(() => null);
  return kept === "schach" || kept === "karotrip" ? kept : null;
}

/** null: signed out, so the next start shows the app and no company. */
export async function keepLook(look: CompanyLook | null, values: PhoneValues = phoneValues): Promise<void> {
  void setSplashLook(look);
  await values.set(LOOK_KEY, look ?? "none").catch(() => undefined);
}
