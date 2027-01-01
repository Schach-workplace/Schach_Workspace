// M2-T05.2 (D-SHELL-01): the last company data a person saw, locked on the
// phone, so Home, Tasks, Inbox, Calendar and opened chats can be read without
// internet.
//
// - Locked with the same method as the waiting chat messages (offlineVault.ts):
//   AES-256-GCM, the key only in the Keychain or Keystore, never in a backup.
//   It has its own key and folder, because wiping this store must never delete
//   messages that still wait to be sent.
// - Only the fields listed in PAGES are written, and only they are read. Money,
//   budgets, receipts, expenses, files and personal details are not in the
//   list, so a new field of the server is never saved by accident.
// - Kept for 7 days at most. Every page was saved at a contact with the server,
//   so after 7 days without contact nothing is left to show.
// - Written only when the server says offlineStorage "device". With "memory",
//   or an older server that says nothing, the store is empty.
// - One company of one person at a time. reset() is for sign-out, company
//   switch and lost access.
// - Bound to the server and to the session: what an ended session left on the
//   phone, because the app was closed before it could delete, never opens again.
// - Nothing here throws: a broken file is deleted and the page has no data.
import {
  offlineRecordName,
  type OfflineVault,
} from "../../../../shared/communication/offlineVault";
import type { OfflineNamespace, OfflinePolicy } from "../../../../shared/communication/offline";
import type { TaskAssignment } from "../../../../shared/taskAssignment";

export const SAVED_DATA_VERSION = 2;
export const SAVED_DATA_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
/** A clock that was set back must not keep data longer. */
const CLOCK_SLACK_MS = 5 * 60 * 1000;
/** Opened chats that are kept; the oldest one goes first. */
export const SAVED_CHATS = 20;

export interface SavedPerson { id: string; name: string; role?: string; departmentId?: string; active?: boolean }
export interface SavedTask {
  id: string; title: string; status: string;
  assignment?: TaskAssignment;
  code?: string; description?: string; version?: number;
  ownerId?: string; reviewerId?: string; createdBy?: string; collaborators?: string[];
  requiresApproval?: boolean; departmentId?: string; projectId?: string; parentId?: string;
  dependencies?: string[]; tags?: string[]; priority?: string; progress?: number;
  estimatedHours?: number; actualHours?: number; recurrence?: string; blockerReason?: string;
  startDate?: string; deadlineMode?: string; dueDate?: string; dueAt?: string; dueTimezone?: string;
  originalDeadlineMode?: string; originalDueDate?: string; originalDueAt?: string; originalDueTimezone?: string;
  deadlineChangeReason?: string; createdAt?: string; completedAt?: string;
  checklist?: { id: string; text: string; done: boolean }[];
}
export interface SavedInboxItem {
  id: string; sourceKind: string; sourceId: string; title: string;
  kind?: string; state?: string; link?: string; ownerName?: string; canDecide?: boolean;
  snoozedUntil?: string | null; dueAt?: string | null;
}
export interface SavedUpdate { id: string; taskId: string; title: string; body?: string; read?: boolean; createdAt?: string }
export interface SavedMeeting {
  id: string; startAt: string; endAt: string;
  meetingId?: string; conversationId?: string; title?: string; kind?: string; callKind?: string; recurring?: boolean;
  organizerId?: string; localStart?: string; timeZone?: string; viewerLocalStart?: string; viewerLocalEnd?: string;
  endedAt?: string; state?: string; status?: string; response?: string;
}
export interface SavedDeadline {
  id: string; title: string; status: string; ownerId: string;
  dueDate: string; deadlineMode: string; dueAt: string; dueTimezone?: string;
}
export interface SavedChat {
  id: string; title: string; kind: string;
  peerId?: string; peerName?: string; topic?: string; archived?: boolean; public?: boolean;
  spaceId?: string | null; categoryId?: string | null; position?: number; unread?: number;
}
export interface SavedMessage {
  id: string; body: string; senderId: string; sequence: number; createdAt: string;
  conversationId?: string; clientMessageId?: string; format?: string; revision?: number;
  removed?: boolean; replyToId?: string; mentionIds?: string[]; mentionAll?: boolean;
  /** Only for a person from outside the company, who is not in the list of people. */
  senderName?: string;
  /** Set by this store: the message had photos or files, which are not saved. */
  filesLeftOut?: boolean;
}

/** What each page keeps. Lists of Home (tasks, meetings, inbox) have own pages. */
export interface SavedPages {
  home: {
    company: { id: string; name?: string; slug?: string; timezone?: string };
    me: SavedPerson;
    people?: SavedPerson[];
    departments?: { id: string; name: string }[];
    projects?: { id: string; name: string; departmentId?: string }[];
    notificationUnread?: number;
  };
  tasks: { rows: SavedTask[] };
  inbox: { rows: SavedInboxItem[]; updates?: SavedUpdate[] };
  calendar: { rows: SavedMeeting[]; deadlines?: SavedDeadline[]; from?: string; to?: string; timeZone?: string };
  chats: { rows: SavedChat[] };
  /** One opened chat, oldest message first. */
  chat: { rows: SavedMessage[] };
}
export type SavedPage = keyof SavedPages;

export interface SavedCopy<K extends SavedPage> {
  data: SavedPages[K];
  /** For the strip: "Showing 4:05 pm data." */
  savedAt: number;
  /** Not everything fitted: do not say "all" or show a total. */
  cut: boolean;
}

// --- The list of fields that may be written -------------------------------

type Shape = "text" | "number" | "flag" | ListShape | FieldsShape;
interface ListShape { list: Shape }
interface FieldsShape { must: Record<string, Shape>; may: Record<string, Shape> }

/** "a b c" becomes { a: shape, b: shape, c: shape }. */
const each = (names: string, shape: Shape): Record<string, Shape> =>
  Object.fromEntries(names.split(" ").map((name) => [name, shape]));
const text = (names: string) => each(names, "text");
const number = (names: string) => each(names, "number");
const flag = (names: string) => each(names, "flag");
const texts = (names: string) => each(names, { list: "text" });
const rows = (must: Record<string, Shape>, may: Record<string, Shape> = {}): ListShape => ({ list: { must, may } });

const person: FieldsShape = { must: text("id name"), may: { ...text("role departmentId"), ...flag("active") } };

const PAGES: Record<SavedPage, FieldsShape> = {
  home: {
    must: { company: { must: text("id"), may: text("name slug timezone") }, me: person },
    may: {
      people: { list: person },
      departments: rows(text("id name")),
      projects: rows(text("id name"), text("departmentId")),
      ...number("notificationUnread"),
    },
  },
  tasks: {
    must: {
      rows: rows(text("id title status"), {
        ...text("code description ownerId reviewerId createdBy departmentId projectId parentId priority recurrence blockerReason"),
        ...text("startDate deadlineMode dueDate dueAt dueTimezone deadlineChangeReason createdAt completedAt"),
        ...text("originalDeadlineMode originalDueDate originalDueAt originalDueTimezone"),
        ...number("version progress estimatedHours actualHours"),
        ...flag("requiresApproval"),
        ...texts("collaborators dependencies tags"),
        assignment: { must: text("kind at"), may: text("byName") },
        checklist: rows({ ...text("id text"), ...flag("done") }),
      }),
    },
    may: {},
  },
  inbox: {
    must: {
      // Without `summary`: the summary of a goal or a claim can hold an amount.
      rows: rows(text("id sourceKind sourceId title"), {
        ...text("kind state link ownerName snoozedUntil dueAt"),
        ...flag("canDecide"),
      }),
    },
    may: { updates: rows(text("id taskId title"), { ...text("body createdAt"), ...flag("read") }) },
  },
  calendar: {
    must: {
      // Without `canJoin`: joining always needs a fresh answer.
      rows: rows(text("id startAt endAt"), {
        ...text("meetingId conversationId title kind callKind organizerId localStart timeZone viewerLocalStart viewerLocalEnd"),
        ...text("endedAt state status response"),
        ...flag("recurring"),
      }),
    },
    may: {
      deadlines: rows(text("id title status ownerId dueDate deadlineMode dueAt"), text("dueTimezone")),
      ...text("from to timeZone"),
    },
  },
  chats: {
    must: {
      rows: rows(text("id title kind"), {
        ...text("peerId peerName topic spaceId categoryId"),
        ...flag("archived public"),
        ...number("position unread"),
      }),
    },
    may: {},
  },
  chat: {
    must: {
      rows: rows({ ...text("id body senderId createdAt"), ...number("sequence") }, {
        ...text("conversationId clientMessageId format replyToId senderName"),
        ...number("revision"),
        ...flag("removed mentionAll filesLeftOut"),
        ...texts("mentionIds"),
      }),
    },
    may: {},
  },
};

/** Inbox kinds without money and files; expenses, receipts, bank and exports are left out. */
const INBOX_KINDS = new Set(["task", "goal", "intake", "record", "bookmark"]);

/** Most rows and most characters of one page. Newest messages stay, first rows of the other lists. */
const LIMITS: Record<SavedPage, { rows: number; characters: number }> = {
  home: { rows: 0, characters: 500_000 },
  tasks: { rows: 1000, characters: 1_000_000 },
  inbox: { rows: 200, characters: 200_000 },
  calendar: { rows: 300, characters: 200_000 },
  chats: { rows: 300, characters: 200_000 },
  chat: { rows: 50, characters: 100_000 },
};

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Copies only what the shape names; undefined when a needed part is missing. */
function pick(shape: Shape, value: unknown): unknown {
  if (shape === "text") return typeof value === "string" ? value : undefined;
  if (shape === "number") return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  if (shape === "flag") return typeof value === "boolean" ? value : undefined;
  if ("list" in shape)
    return Array.isArray(value) ? value.map((v) => pick(shape.list, v)).filter((v) => v !== undefined) : undefined;
  if (!isFields(value)) return undefined;
  const out: Fields = {};
  for (const [name, part] of Object.entries(shape.must)) {
    const kept = pick(part, value[name]);
    if (kept === undefined) return undefined;
    out[name] = kept;
  }
  for (const [name, part] of Object.entries(shape.may)) {
    const kept = pick(part, value[name]);
    if (kept !== undefined) out[name] = kept;
  }
  return out;
}

const fieldRows = (value: unknown): Fields[] => (Array.isArray(value) ? value.filter(isFields) : []);
const notEmpty = (value: unknown) => Array.isArray(value) && value.length > 0;

/** Rules that a list of fields cannot say: which rows, and what a message had. */
function chosenRows(page: SavedPage, input: unknown): unknown {
  if (!isFields(input)) return input;
  if (page === "inbox")
    return {
      ...input,
      rows: fieldRows(input.rows).filter((row) => INBOX_KINDS.has(String(row.sourceKind))),
      updates: fieldRows(input.updates).filter((row) => !row.expenseId),
    };
  if (page === "chat")
    return {
      ...input,
      rows: fieldRows(input.rows).map((row) => ({
        ...row,
        // The text of a removed message is never kept.
        ...(row.removed === true ? { body: "" } : {}),
        ...(["mediaIds", "images", "recordings", "unavailableMediaIds", "deletedMediaIds"].some((name) => notEmpty(row[name]))
          ? { filesLeftOut: true }
          : {}),
      })),
    };
  return input;
}

/** The part of the data that may be on the phone, within its limits; null: nothing. */
export function onlyAllowed<K extends SavedPage>(
  page: K,
  input: SavedPages[K],
): { data: SavedPages[K]; cut: boolean } | null {
  const data = pick(PAGES[page], chosenRows(page, input));
  if (!isFields(data)) return null;
  const limit = LIMITS[page];
  // Left out rows are missing too: an inbox with only an expense is not an empty inbox
  let cut = page === "inbox" && fieldRows((data as Fields).rows).length < fieldRows((input as Fields).rows).length;
  const keep = (count: number) => {
    const list = data.rows as unknown[];
    if (list.length <= count) return;
    data.rows = page === "chat" ? list.slice(list.length - count) : list.slice(0, count);
    cut = true;
  };
  if (Array.isArray(data.rows)) keep(limit.rows);
  while (JSON.stringify(data).length > limit.characters) {
    if (!notEmpty(data.rows)) return null;
    keep(Math.floor((data.rows as unknown[]).length * 0.75));
  }
  // pick() has checked every field against PAGES, which mirrors SavedPages.
  return { data: data as unknown as SavedPages[K], cut };
}

// --- The store ------------------------------------------------------------

/** `session`: the token. Only a short mark of it is kept, never the token itself. */
export type SavedScope = OfflineNamespace & { session?: string };

interface Entry { page: SavedPage; id: string; at: number }
interface Index { v: number; scope: Required<SavedScope>; entries: Entry[] }
interface PageRecord extends Entry { v: number; scope: Required<SavedScope>; cut: boolean; data: unknown }

const INDEX = "index";
const sessionMark = (serverOrigin: string, session: string | undefined) =>
  session ? offlineRecordName({ serverOrigin, companyId: "session", userId: session }) : "";
const sameScope = (a: Required<SavedScope> | undefined, b: Required<SavedScope>) =>
  a?.serverOrigin === b.serverOrigin && a.companyId === b.companyId && a.userId === b.userId && a.session === b.session;
const recordName = (scope: OfflineNamespace, page: SavedPage, id: string) =>
  offlineRecordName({ ...scope, userId: JSON.stringify([scope.userId, page, id]) });
const parse = <T,>(raw: string | null): Partial<T> | null => {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isFields(value) ? (value as unknown as Partial<T>) : null;
  } catch {
    return null;
  }
};

export class SavedData {
  private vault: OfflineVault | null = null;
  private readonly open?: () => Promise<OfflineVault | null>;
  private scope: Required<SavedScope> | null = null;
  private policy: OfflinePolicy | null = null;
  private entries: Entry[] = [];
  /** Changes with every reset, so late work of the old company does nothing. */
  private run = 0;
  /** Deleting is due: until it worked, nothing is read or written. */
  private wipeAgain = false;
  private loading: Promise<void> = Promise.resolve();
  private lane: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;

  /** @param options.open opens the vault when something must be deleted before configure(). */
  constructor(
    options: { vault?: OfflineVault | null; open?: () => Promise<OfflineVault | null>; now?: () => number } = {},
  ) {
    this.vault = options.vault ?? null;
    this.open = options.open;
    this.now = options.now ?? (() => Date.now());
  }

  /** One step after the other; a failure gives the fallback. */
  private step<T>(work: () => Promise<T>, fallback: T): Promise<T> {
    const next = this.lane.then(work).catch(() => fallback);
    this.lane = next;
    return next;
  }

  private fresh(at: number) {
    const age = this.now() - at;
    return age < SAVED_DATA_DAYS_MS && age > -CLOCK_SLACK_MS;
  }

  private async wipe() {
    this.entries = [];
    this.wipeAgain = true;
    // A refused session or an early sign-out comes before anything opened the vault.
    this.vault ??= (await this.open?.()) ?? null;
    if (!this.vault) return;
    await this.vault.wipe();
    this.wipeAgain = false;
  }

  /** null where the phone cannot lock data: then nothing is saved. */
  configure(vault: OfflineVault | null) {
    this.vault = vault;
    if (vault && this.wipeAgain) void this.step(() => this.wipe(), undefined);
  }

  /** offlineStorage of connect/v2/capabilities; missing means "memory". */
  setPolicy(policy: OfflinePolicy | undefined): Promise<void> {
    const next = policy === "device" ? "device" : "memory";
    if (next === this.policy) return this.loading;
    this.policy = next;
    return next === "memory" ? this.step(() => this.wipe(), undefined) : this.loading;
  }

  /** Opens the store for one person in one company and deletes what is too old. */
  attach({ serverOrigin, companyId, userId, session }: SavedScope): Promise<void> {
    return this.enter({ serverOrigin, companyId, userId, session: sessionMark(serverOrigin, session) });
  }

  /**
   * A start without internet: only this store still knows who was here last.
   * Opens it for that person and company, if it belongs to this server and to
   * this same session. Otherwise null.
   */
  async attachLast(serverOrigin: string, session: string): Promise<OfflineNamespace | null> {
    const { run } = this;
    const mark = sessionMark(serverOrigin, session);
    if (!mark) return null;
    const last =
      this.scope ??
      (await this.step<Required<SavedScope> | null>(async () => {
        if (run !== this.run || !this.vault || this.wipeAgain) return null;
        const index = parse<Index>(await this.vault.read(INDEX));
        const scope: Partial<SavedScope> = index?.v === SAVED_DATA_VERSION && index.scope ? index.scope : {};
        return typeof scope.companyId === "string" && typeof scope.userId === "string"
          ? {
              serverOrigin: scope.serverOrigin ?? "",
              companyId: scope.companyId,
              userId: scope.userId,
              session: scope.session ?? "",
            }
          : null;
      }, null));
    if (run !== this.run || last?.serverOrigin !== serverOrigin || last.session !== mark) return null;
    await this.enter(last);
    return this.scope === last ? { serverOrigin, companyId: last.companyId, userId: last.userId } : null;
  }

  private enter(scope: Required<SavedScope>): Promise<void> {
    if (this.scope && sameScope(this.scope, scope)) return this.loading;
    const run = ++this.run;
    this.scope = scope;
    this.entries = [];
    this.loading = this.step(async () => {
      if (run !== this.run || !this.vault) return;
      const index = this.wipeAgain || this.policy === "memory" ? null : parse<Index>(await this.vault.read(INDEX));
      // Another company or person, another version, or a broken list.
      if (index?.v !== SAVED_DATA_VERSION || !sameScope(index.scope, scope) || !Array.isArray(index.entries))
        return this.wipe();
      const known = index.entries.filter((e) => isFields(e) && Object.hasOwn(PAGES, e.page) && typeof e.id === "string");
      const kept = known.filter((e) => this.fresh(e.at));
      if (run !== this.run) return;
      if (!kept.length) return this.wipe();
      this.entries = kept;
      for (const old of known) if (!kept.includes(old)) await this.vault.remove(recordName(scope, old.page, old.id));
    }, undefined);
    return this.loading;
  }

  private writeIndex(scope: Required<SavedScope>) {
    return this.vault!.write(INDEX, JSON.stringify({ v: SAVED_DATA_VERSION, scope, entries: this.entries } satisfies Index));
  }

  private async drop(scope: Required<SavedScope>, gone: (entry: Entry) => boolean) {
    const old = this.entries.filter(gone);
    if (!old.length) return;
    this.entries = this.entries.filter((entry) => !gone(entry));
    for (const entry of old) await this.vault!.remove(recordName(scope, entry.page, entry.id));
    await this.writeIndex(scope);
  }

  /**
   * Keeps a fresh answer of the server. Never call it with data that was read
   * from this store: that would make old data look new.
   * @param id the conversation, for the page "chat".
   * @returns true when it is on the phone.
   */
  /** @param cut the server itself did not send everything. */
  save<K extends SavedPage>(page: K, input: SavedPages[K], id = "", cut = false): Promise<boolean> {
    const { scope, run } = this;
    const at = this.now();
    if (!scope || !this.vault || this.policy !== "device" || (page === "chat") !== !!id) return Promise.resolve(false);
    return this.step(async () => {
      if (run !== this.run || this.policy !== "device" || this.wipeAgain) return false;
      const allowed = onlyAllowed(page, input);
      if (!allowed) return false;
      const others = this.entries.filter((e) => e.page !== page || e.id !== id);
      this.entries = [...others, { page, id, at }];
      // The list first: after a crash it names a page that is not there, and
      // never misses one that is.
      await this.writeIndex(scope);
      const record: PageRecord = { v: SAVED_DATA_VERSION, scope, page, id, at, data: allowed.data, cut: allowed.cut || cut };
      // The vault keeps the version before; here it would only be old data.
      await this.vault!.remove(recordName(scope, page, id));
      await this.vault!.write(recordName(scope, page, id), JSON.stringify(record));
      const chats = this.entries.filter((e) => e.page === "chat").sort((a, b) => b.at - a.at);
      const extra = new Set(chats.slice(SAVED_CHATS));
      await this.drop(scope, (entry) => extra.has(entry));
      return run === this.run;
    }, false);
  }

  /** The last data of a page, or null: then the page needs internet. */
  read<K extends SavedPage>(page: K, id = ""): Promise<SavedCopy<K> | null> {
    const { scope, run } = this;
    if (!scope || !this.vault) return Promise.resolve(null);
    return this.step<SavedCopy<K> | null>(async () => {
      if (run !== this.run || this.policy === "memory") return null;
      const entry = this.entries.find((e) => e.page === page && e.id === id);
      if (!entry) return null;
      const record = this.fresh(entry.at)
        ? parse<PageRecord>(await this.vault!.read(recordName(scope, page, id)))
        : null;
      const usable =
        record?.v === SAVED_DATA_VERSION && sameScope(record.scope, scope) && record.page === page &&
        record.id === id && typeof record.at === "number" && this.fresh(record.at);
      // The list of fields is checked again: an older app may have saved more.
      const allowed = usable ? onlyAllowed(page, record.data as SavedPages[K]) : null;
      if (run !== this.run) return null;
      if (!allowed) {
        await this.drop(scope, (e) => e === entry);
        return null;
      }
      return { data: allowed.data, savedAt: record!.at!, cut: allowed.cut || record!.cut === true };
    }, null);
  }

  /** Deletes one page, for example a chat the person may not open any more. */
  remove(page: SavedPage, id = ""): Promise<void> {
    const { scope, run } = this;
    if (!scope || !this.vault) return Promise.resolve();
    return this.step(async () => {
      if (run === this.run) await this.drop(scope, (e) => e.page === page && e.id === id);
    }, undefined);
  }

  /** True while the store belongs to this person in this company. */
  isFor(companyId: string, userId: string) {
    return this.scope?.companyId === companyId && this.scope.userId === userId;
  }

  /** Deletes the chats that are not in the list of the server any more. */
  keepOnlyChats(ids: readonly string[]): Promise<void> {
    const { scope, run } = this;
    if (!scope || !this.vault) return Promise.resolve();
    const open = new Set(ids);
    return this.step(async () => {
      if (run === this.run) await this.drop(scope, (e) => e.page === "chat" && !open.has(e.id));
    }, undefined);
  }

  /** Sign-out, company switch, lost access: deletes the key, then every file. */
  reset(): Promise<void> {
    this.run++;
    this.scope = null;
    this.entries = [];
    // Another company can have another rule; the server says it again.
    this.policy = null;
    this.loading = this.step(() => this.wipe(), undefined);
    return this.loading;
  }
}

/** The store of the app. */
export const savedData = new SavedData({ open: () => theVault() });

export const SAVED_DATA_KEY_SUFFIX = ".saved-data";
export const SAVED_DATA_DIRECTORY = "workplace-saved-data";

/** The vault of the waiting messages with an own key and an own folder. */
export async function openSavedDataVault(): Promise<OfflineVault | null> {
  try {
    const [{ sealedVault }, { documentFileStore, nativeCipher }, secure, { Directory, Paths }] = await Promise.all([
      import("../../../../shared/communication/offlineVault"),
      import("../../offlineVault"),
      import("expo-secure-store"),
      import("expo-file-system"),
    ]);
    const cipher = nativeCipher({
      getItemAsync: (key, options) => secure.getItemAsync(key + SAVED_DATA_KEY_SUFFIX, options),
      setItemAsync: (key, value, options) => secure.setItemAsync(key + SAVED_DATA_KEY_SUFFIX, value, options),
      deleteItemAsync: (key, options) => secure.deleteItemAsync(key + SAVED_DATA_KEY_SUFFIX, options),
    });
    return sealedVault(documentFileStore(() => new Directory(Paths.document, SAVED_DATA_DIRECTORY)), cipher);
  } catch {
    return null;
  }
}

let vault: Promise<OfflineVault | null> | null = null;
/** One vault for the whole app, because it holds the key. */
const theVault = () => (vault ??= openSavedDataVault());

let configured: Promise<void> | null = null;
/** Once, before the first attach. The native parts load only here. */
export function configureSavedData(): Promise<void> {
  return (configured ??= theVault().then((opened) => savedData.configure(opened)));
}
