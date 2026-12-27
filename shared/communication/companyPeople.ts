// Owner, 27 December 2026: who plans a meeting sees every colleague by name and can invite several of them, also from
// other departments. The list of people that comes with the workspace holds only those a person works with. This one is
// the directory that every active member may read: name and job title, nothing else.
import { directorySearchParams } from "./search";

export interface Colleague {
  id: string;
  name: string;
  title: string;
}
/** `failed`: the last try did not work. Names of before stay. */
export interface CompanyPeople {
  people: readonly Colleague[];
  state: "loading" | "ready" | "failed";
}
type Get = (path: string) => Promise<unknown>;

const PAGE = 50; // the most that the server gives at once
const MOST_PAGES = 200;
const FRESH_MS = 5 * 60_000;
const NOBODY: CompanyPeople = { people: [], state: "loading" };

export const companyPeoplePath = (company: string, cursor?: string) =>
  `/companies/${encodeURIComponent(company)}/connect/v2/search/people?${directorySearchParams("", cursor, PAGE)}`;

/** Everybody in the company, by name. Also the person who asks. */
export async function readCompanyPeople(get: Get, company: string): Promise<Colleague[]> {
  const found = new Map<string, Colleague>();
  let cursor: string | undefined;
  for (let page = 0; page < MOST_PAGES; page++) {
    const { people, nextCursor } = ((await get(companyPeoplePath(company, cursor))) ?? {}) as {
      people?: unknown;
      nextCursor?: unknown;
    };
    if (!Array.isArray(people)) throw new Error("The list of colleagues could not be read.");
    for (const one of people as Partial<Colleague>[])
      if (typeof one?.id === "string" && typeof one.name === "string")
        found.set(one.id, { id: one.id, name: one.name, title: typeof one.title === "string" ? one.title : "" });
    if (typeof nextCursor !== "string" || !nextCursor) return [...found.values()];
    // The same place again would never end
    if (nextCursor === cursor) break;
    cursor = nextCursor;
  }
  throw new Error("The list of colleagues could not be read to its end.");
}

/** One list for the whole app: the form, the invitation and the names in a meeting read the same one. */
class CompanyPeopleStore {
  private company = "";
  private now = NOBODY;
  private at = 0;
  private turn = 0;
  private work: Promise<void> | null = null;
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  read = (company: string) => (company && company === this.company ? this.now : NOBODY);

  /** Reads the list when it is not there or old. A second call waits for the same answer. */
  load(company: string, get: Get, again = false): Promise<void> {
    if (!company) return Promise.resolve();
    if (company !== this.company) {
      this.clear();
      this.company = company;
    }
    if (this.work) return this.work;
    if (!again && this.now.state === "ready" && Date.now() - this.at < FRESH_MS) return Promise.resolve();
    const turn = this.turn;
    if (this.now.state === "failed") this.set({ people: this.now.people, state: "loading" });
    this.work = readCompanyPeople(get, company)
      .then(
        (people) => {
          if (turn !== this.turn) return;
          this.at = Date.now();
          this.set({ people, state: "ready" });
        },
        () => {
          if (turn === this.turn) this.set({ people: this.now.people, state: "failed" });
        },
      )
      .finally(() => {
        if (turn === this.turn) this.work = null;
      });
    return this.work;
  }

  /** Another person, company or right: nothing of before may stay. */
  clear = () => {
    this.turn++;
    this.company = "";
    this.work = null;
    this.at = 0;
    this.set(NOBODY);
  };

  private set(next: CompanyPeople) {
    this.now = next;
    for (const listener of [...this.listeners]) listener();
  }
}
export const companyPeople = new CompanyPeopleStore();
export const clearCompanyPeople = companyPeople.clear;

/** People as the workspace knows them. They have more, for example the number that tells two equal names apart. */
export interface KnownPerson {
  id: string;
  name: string;
  title?: string;
  employeeId?: string;
  active?: boolean;
}

/** Everybody who can be invited: the known people and all other colleagues, by name, without me. */
export function everybody<T extends KnownPerson>(
  known: readonly T[],
  directory: readonly Colleague[],
  me: string,
): (T | (Colleague & { employeeId?: undefined; active?: undefined }))[] {
  const gone = new Set(known.filter(({ active }) => active === false).map(({ id }) => id));
  const here = known.filter(({ id }) => id !== me && !gone.has(id));
  const seen = new Set(here.map(({ id }) => id));
  const others = directory.filter(({ id }) => id !== me && !seen.has(id) && !gone.has(id));
  return [...here, ...others].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}
