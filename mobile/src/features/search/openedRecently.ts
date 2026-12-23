// M3-T04.2 (G-AI-B01): the last records a person opened, for the page Search.
//
// - Only the kind and the ID are kept, never a title. Search reads the title
//   fresh, so a record the person may not see any more has no name to show.
// - One company of one person at a time. clear() is for sign-out, company
//   switch and lost access (scope.ts).
// - Nothing here throws: without the storage of the phone the list lives until
//   the app closes.
import { pageOf } from "../shell/tabs";

export type OpenedKind = "task" | "project" | "person" | "chat" | "meeting";
export interface OpenedRecord { kind: OpenedKind; id: string }

export const OPENED_LIMIT = 10;
export const OPENED_KEY = "schach.opened";

const KINDS: Readonly<Record<string, OpenedKind>> = {
  "/task/[id]": "task",
  "/project/[id]": "project",
  "/people/[id]": "person",
  "/chat/[id]": "chat",
  "/meeting/[id]": "meeting",
};

/** "/task/t_1" is a task; null: this page is no record of the list. */
export function openedFromAddress(address: string): OpenedRecord | null {
  const { key, id } = pageOf(address);
  if (!id || !Object.hasOwn(KINDS, key)) return null;
  try {
    return { kind: KINDS[key], id: decodeURIComponent(id) };
  } catch {
    return null;
  }
}

/** Small values in the Keychain or Keystore. */
export interface OpenedStorage {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

const phone: OpenedStorage = {
  get: async (key) => (await import("expo-secure-store")).getItemAsync(key),
  set: async (key, value) => (await import("expo-secure-store")).setItemAsync(key, value),
  remove: async (key) => (await import("expo-secure-store")).deleteItemAsync(key),
};

const isRecord = (value: unknown): value is OpenedRecord => {
  const { kind, id } = (value ?? {}) as Partial<OpenedRecord>;
  return typeof id === "string" && !!id && Object.values(KINDS).includes(kind as OpenedKind);
};
const same = (a: OpenedRecord, b: OpenedRecord) => a.kind === b.kind && a.id === b.id;

/** What the phone kept for this person and company. */
function parse(raw: string | null, scope: string): OpenedRecord[] {
  try {
    const value = JSON.parse(raw ?? "null") as { scope?: unknown; records?: unknown } | null;
    if (value?.scope !== scope || !Array.isArray(value.records)) return [];
    return value.records.filter(isRecord).map(({ kind, id }) => ({ kind, id }));
  } catch {
    return [];
  }
}

export interface OpenedView { scope: string; records: readonly OpenedRecord[] }
const NOTHING: OpenedView = { scope: "", records: [] };

export class OpenedRecently {
  private view = NOTHING;
  /** Changes with every clear and every other company, so late work does nothing. */
  private run = 0;
  /** The phone could not delete: what it still has must not come back. */
  private removeFailed = false;
  private lane: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly storage: OpenedStorage = phone) {}

  private step(work: () => Promise<void>): Promise<void> {
    this.lane = this.lane.then(work).catch(() => {});
    return this.lane;
  }
  private show(view: OpenedView) {
    this.view = view;
    for (const listener of [...this.listeners]) listener();
  }
  private async remove() {
    this.removeFailed = true;
    await this.storage.remove(OPENED_KEY);
    this.removeFailed = false;
  }
  private write(run: number) {
    return this.step(async () => {
      if (run === this.run) await this.storage.set(OPENED_KEY, JSON.stringify(this.view));
    });
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  readonly read = (): OpenedView => this.view;

  /** Opens the list of one person in one company. */
  attach(scope: string): Promise<void> {
    if (!scope || this.view.scope === scope) return this.lane;
    const run = ++this.run;
    this.show({ scope, records: [] });
    return this.step(async () => {
      if (this.removeFailed) await this.remove();
      const kept = parse(await this.storage.get(OPENED_KEY), scope);
      if (run !== this.run || !kept.length) return;
      // Something can be opened before the phone has answered
      const now = this.view.records;
      const older = kept.filter((record) => !now.some((one) => same(one, record)));
      this.show({ scope, records: [...now, ...older].slice(0, OPENED_LIMIT) });
    });
  }

  /** The newest one stands first. */
  remember(scope: string, { kind, id }: OpenedRecord): Promise<void> {
    if (!scope || !id) return this.lane;
    void this.attach(scope);
    const record = { kind, id };
    const others = this.view.records.filter((one) => !same(one, record));
    this.show({ scope, records: [record, ...others].slice(0, OPENED_LIMIT) });
    return this.write(this.run);
  }

  /** The server says that the record is gone, or not for this person any more. */
  drop(scope: string, record: OpenedRecord): Promise<void> {
    if (scope !== this.view.scope || !this.view.records.some((one) => same(one, record))) return this.lane;
    this.show({ scope, records: this.view.records.filter((one) => !same(one, record)) });
    return this.write(this.run);
  }

  /** Sign-out, company switch, lost access. */
  clear(): Promise<void> {
    this.run++;
    if (this.view !== NOTHING) this.show(NOTHING);
    return this.step(() => this.remove());
  }
}

/** The list of the app. */
export const openedRecently = new OpenedRecently();
