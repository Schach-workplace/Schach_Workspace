// M5-T01.2: the data of the Inbox. The page, the tab bar and the bar under every inner page show the same
// number, so all of them read one store: one load, one answer, one count. The store holds the data of one
// person in one company, and forgets it with that person, company or right.
import { router } from "expo-router";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { AttentionTransitionInput } from "../../../../shared/attention/types";
import type { NotificationCenter } from "../../../../shared/communication/notifications";
import { registerScopeReset } from "../../../../shared/communication/scopeStores";
import {
  notificationHistoryPath,
  unreadNotificationCount,
  type NotificationPage,
} from "../../../../shared/notificationHistory";
import { applyAppBadge } from "../../appBadge";
import { client, NativeApiError } from "../../client";
import { openActiveMeetingLobby } from "../../meetingLobbyNotice";
import { loadNotificationCenter, markNotificationsRead } from "../../notifications";
import { setRealtimeDnd } from "../../realtime";
import type { Invitation } from "../auth/useMyInvitations";
import { HOME_ZONE, homeSource } from "../home/homeParts";
import { savedData } from "../shell/savedData";
import { useWorkspace } from "../shell/WorkspaceProvider";
import {
  CHAT_REASONS,
  inboxNumber,
  inboxRows,
  type InboxData,
  type InboxItem,
  type InboxRow,
  type InboxRows,
  type InboxView,
  type WorkUpdate,
} from "./inboxModel";

type Workspace = ReturnType<typeof useWorkspace>;

// --- What the server is asked ---------------------------------------------------------------------------

/** A list that the server gives in parts. */
type Page<T> = { rows: readonly T[]; next: string; snapshot: string; pages: number };
type Place = Pick<Page<unknown>, "next" | "snapshot">;
type Answers = {
  items: readonly InboxItem[];
  done: Page<InboxItem>;
  unread: Page<WorkUpdate>;
  all: Page<WorkUpdate>;
  chat: NotificationCenter;
  invitations: readonly Invitation[];
};
export type InboxSource = keyof Answers;
type PagedSource = "done" | "unread" | "all";

const rootOf = (company: string) => `/companies/${encodeURIComponent(company)}`;

async function attention(company: string, state: "open" | "all", after?: Place): Promise<Page<InboxItem>> {
  const query = new URLSearchParams({ state, decisionsOnly: "false", limit: "100" });
  if (after) query.set("cursor", after.next);
  const { items, hasMore, cursor } = await client.request<{
    items?: InboxItem[] | null;
    hasMore?: boolean;
    cursor?: string;
  }>(`${rootOf(company)}/attention?${query}`);
  // The same place again would never end
  if (hasMore && (!cursor || cursor === after?.next)) throw new Error("Invalid attention cursor.");
  return { rows: items ?? [], next: hasMore ? cursor! : "", snapshot: "", pages: 1 };
}

async function updates(company: string, filter: "unread" | "all", after?: Place): Promise<Page<WorkUpdate>> {
  const page = await client.request<NotificationPage<WorkUpdate>>(
    rootOf(company) + notificationHistoryPath(filter, after && { snapshot: after.snapshot, cursor: after.next }),
  );
  return { rows: page.items ?? [], next: page.nextCursor ?? "", snapshot: page.snapshot ?? "", pages: 1 };
}

function join<T extends { id: string }>(first: Page<T>, then: Page<T>): Page<T> {
  const known = new Set(first.rows.map(({ id }) => id));
  return {
    rows: [...first.rows, ...then.rows.filter(({ id }) => !known.has(id))],
    next: then.next === first.next ? "" : then.next,
    snapshot: first.snapshot,
    pages: first.pages + 1,
  };
}

/** Reads again as many parts as the person has on the screen, so that the list does not get shorter. */
async function pagesOf<T extends { id: string }>(count: number, read: (after?: Page<T>) => Promise<Page<T>>) {
  let page = await read();
  while (page.next && page.pages < count) page = join(page, await read(page));
  return page;
}

const READ: { [K in InboxSource]: (company: string, pages: number) => Promise<Answers[K]> } = {
  // All of them: each one waits for this person, and they are counted
  items: async (company) => (await pagesOf<InboxItem>(Infinity, (after) => attention(company, "open", after))).rows,
  done: (company, pages) => pagesOf(pages, (after) => attention(company, "all", after)),
  unread: (company, pages) => pagesOf(pages, (after) => updates(company, "unread", after)),
  all: (company, pages) => pagesOf(pages, (after) => updates(company, "all", after)),
  chat: (company) => loadNotificationCenter(company),
  invitations: async () => (await client.request<{ invitations?: Invitation[] | null }>("/invitations")).invitations ?? [],
};

// --- The store ------------------------------------------------------------------------------------------

type InboxState = {
  /** Server, company, person and rights. null: nobody. */
  owner: string | null;
  data: Partial<Answers>;
  /** The last try did not work. Data of before stays. */
  failed: ReadonlySet<InboxSource>;
  /** Work that the server refuses. While one is in here nothing of the Inbox shows, also not the other parts. */
  refused: ReadonlySet<InboxSource>;
  /** Older rows at the end of the list. */
  older: "" | "loading" | "failed";
  /** The time of the last answer: what is set to later is counted with it. */
  at: number;
};
const nothing = (owner: string | null = null): InboxState => ({
  owner,
  data: {},
  failed: new Set(),
  refused: new Set(),
  older: "",
  at: 0,
});
const NOBODY = nothing();

const statusOf = (error: unknown) => (error instanceof NativeApiError ? error.status : null);
const isRefusal = (error: unknown) => [401, 403, 404].includes(statusOf(error) ?? -1);

/** The same copy again only once a minute, so that the time in the strip stays true. */
const KEEP_EVERY_MS = 60_000;

type Job = { generation: number; work: Promise<void> };

class InboxStore {
  private state = NOBODY;
  private company = "";
  private readonly listeners = new Set<() => void>();
  private readonly running = new Map<InboxSource, Job>();
  private readonly reasons = new Map<InboxSource, string>();
  /** Requests that the app stopped itself. They are asked again, and nobody is told. */
  private readonly stopped = new Set<InboxSource>();
  private kept = { text: "", at: 0 };

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  readonly read = () => this.state;

  private set(next: Partial<InboxState>) {
    this.state = { ...this.state, ...next };
    for (const listener of [...this.listeners]) listener();
  }

  /** Another person, company or right: everything of before goes away. */
  open(owner: string | null, company: string) {
    if (owner === this.state.owner) return;
    this.company = company;
    this.forget(owner);
  }
  /** Sign-out, company switch, lost access. */
  reset() {
    this.forget(this.state.owner);
  }
  private forget(owner: string | null) {
    this.running.clear(); // their answers belong to nobody now
    this.reasons.clear();
    this.stopped.clear();
    this.kept = { text: "", at: 0 };
    this.set(nothing(owner));
  }

  /** Reads when there is a new reason. Many bars on the screen have the same one, and one of them asks. */
  check(sources: readonly InboxSource[], reason: string) {
    for (const source of sources) {
      if (this.reasons.get(source) === reason) continue;
      this.reasons.set(source, reason);
      void this.load(source);
    }
  }
  retryFailed() {
    for (const source of new Set([...this.state.failed, ...this.stopped])) void this.load(source);
  }
  /** After a failure of the whole page: as if nobody had asked before. */
  startAgain(sources: readonly InboxSource[]) {
    // A refusal took the invitations away too, so everything that failed comes back
    const again = new Set([...sources, ...this.state.failed]);
    this.set({ failed: new Set(), refused: new Set() });
    for (const source of again) void this.load(source);
  }
  /** Reads now, also when a read is on its way: that one is older than what the person just did. */
  again(source: InboxSource): Promise<void> {
    this.running.delete(source);
    return this.load(source);
  }

  /** Never throws: the state says what went wrong. */
  load<K extends InboxSource>(source: K): Promise<void> {
    if (!this.state.owner) return Promise.resolve();
    const busy = this.running.get(source);
    if (busy?.generation === client.generation) return busy.work;
    const page = this.state.data[source] as { pages?: number } | undefined;
    const job: Job = { generation: client.generation, work: Promise.resolve() };
    const current = () => {
      if (this.running.get(source) !== job) return false;
      if (job.generation === client.generation) return true;
      this.stopped.add(source); // an open chat or a new right stops all requests
      return false;
    };
    this.stopped.delete(source);
    this.running.set(source, job);
    job.work = READ[source](this.company, page?.pages ?? 1)
      .then(
        (answer) => {
          if (current()) this.put(source, answer);
        },
        (error: unknown) => {
          if (current()) this.fail(source, error);
        },
      )
      .finally(() => {
        if (this.running.get(source) === job) this.running.delete(source);
      });
    return job.work;
  }

  private put<K extends InboxSource>(source: K, answer: Answers[K]) {
    const failed = new Set(this.state.failed);
    failed.delete(source);
    const refused = new Set(this.state.refused);
    refused.delete(source);
    this.set({ data: { ...this.state.data, [source]: answer }, failed, refused, at: Date.now() });
    const { chat } = this.state.data;
    if (source === "chat" && chat) {
      applyAppBadge(chat.summary.total);
      setRealtimeDnd(this.company, chat.dnd.active);
    } else this.keep();
  }

  private fail(source: InboxSource, error: unknown) {
    // An older server without invitations
    if (source === "invitations" && statusOf(error) === 404) return this.put(source, []);
    const failed = new Set(this.state.failed).add(source);
    if (!isRefusal(error)) return this.set({ failed });
    if (source === "chat" || source === "invitations")
      return this.set({ failed, data: { ...this.state.data, [source]: undefined } });
    // The other parts go away too. As failed ones they are asked again with this one
    for (const other of [...(Object.keys(this.state.data) as InboxSource[]), ...this.running.keys()]) failed.add(other);
    this.running.clear();
    this.kept = { text: "", at: 0 };
    this.set({ ...nothing(this.state.owner), failed, refused: new Set(this.state.refused).add(source) });
    void savedData.remove("inbox");
  }

  /** The next part at the end of the list. */
  async older(source: PagedSource) {
    const { owner, older } = this.state;
    if (older === "loading") return;
    const generation = client.generation;
    this.set({ older: "loading" });
    await this.running.get(source)?.work;
    const same = () => owner === this.state.owner && generation === client.generation;
    try {
      if (same()) await this.next(source, same);
      if (owner === this.state.owner && this.state.older) this.set({ older: "" });
    } catch (error) {
      if (owner !== this.state.owner) return;
      if (same() && isRefusal(error)) this.fail(source, error);
      else this.set({ older: same() ? "failed" : "" });
    }
  }
  private async next(source: PagedSource, same: () => boolean) {
    const page = this.state.data[source];
    if (!page?.next) return;
    const answer: Page<{ id: string }> =
      source === "done" ? await attention(this.company, "all", page) : await updates(this.company, source, page);
    const now: Page<{ id: string }> | undefined = this.state.data[source];
    // Read again meanwhile: then the place is another one
    if (!same() || now?.next !== page.next) return;
    this.set({ data: { ...this.state.data, [source]: join(now, answer) }, at: Date.now() });
  }

  /** The server has marked these as read. */
  markRead(owner: string | null, { work, chat }: { work: readonly string[] | "all"; chat: readonly string[] }) {
    if (!owner || owner !== this.state.owner) return;
    // An answer that is on its way is older than the mark
    for (const source of ["unread", "all", "chat"] as const) if (this.running.delete(source)) this.stopped.add(source);
    const { unread, all, chat: center } = this.state.data;
    const read = (page: Page<WorkUpdate>): Page<WorkUpdate> => ({
      ...page,
      rows: page.rows.map((one) => (!one.read && (work === "all" || work.includes(one.id)) ? { ...one, read: true } : one)),
      ...(work === "all" && page === unread ? { next: "" } : {}),
    });
    this.set({
      data: {
        ...this.state.data,
        ...(unread ? { unread: read(unread) } : {}),
        ...(all ? { all: read(all) } : {}),
        ...(center
          ? { chat: { ...center, items: center.items.map((one) => (chat.includes(one.eventId) ? { ...one, read: true } : one)) } }
          : {}),
      },
    });
    this.keep();
  }

  /** The copy for the time without internet. The store of the phone decides itself what may be in it. */
  private keep() {
    const { items, unread } = this.state.data;
    if (!items || this.state.refused.size) return;
    const copy = {
      rows: [...items],
      ...(unread ? { updates: unread.rows.map((one) => ({ ...one, taskId: one.taskId ?? "" })) } : {}),
    };
    const text = JSON.stringify(copy);
    const now = Date.now();
    if (text === this.kept.text && Math.abs(now - this.kept.at) < KEEP_EVERY_MS) return;
    this.kept = { text, at: now };
    void savedData.save("inbox", copy);
  }
}

export const inboxStore = new InboxStore();
registerScopeReset("inbox", () => inboxStore.reset());

// --- The hooks ------------------------------------------------------------------------------------------

const ownerOf = ({ company, session, policyEpoch }: Workspace) =>
  session && company ? JSON.stringify([client.endpoint, company, session.user.id, policyEpoch]) : null;
const liveWork = ({ company, foreground, work }: Workspace) => (foreground && work?.company.id === company ? work : null);
/** An older server has no pages of updates. It sends the newest ones with the work. */
const hasPages = (work: Workspace["work"]) => typeof work?.notificationUnread === "number";

/** A page that nobody looks at keeps only the number true: about once a minute. */
const QUIET_BEATS = 4;

/**
 * Loads the Inbox and keeps it fresh.
 * @param visible the page is open. Then every beat of the app and each opening reads again.
 */
export function useInboxState(visible: boolean, view: InboxView = "unread"): InboxState {
  const w = useWorkspace();
  const { company } = w;
  const owner = ownerOf(w);
  const work = liveWork(w);
  const live = !!work && !!owner;
  const pages = hasPages(work);
  const all = visible && view === "all";
  const beat = `${visible}:${Math.floor(w.attentionEpoch / (visible ? 1 : QUIET_BEATS))}:${w.recordEpoch}`;
  const news = `${visible}:${work?.notificationTotal ?? ""}:${work?.notificationUnread ?? ""}`;

  useEffect(() => {
    inboxStore.open(owner, company);
  }, [owner, company]);
  useEffect(() => {
    if (!live) return;
    inboxStore.check(all ? ["items", "chat", "done"] : ["items", "chat"], beat);
    inboxStore.retryFailed();
  }, [owner, live, all, beat]);
  useEffect(() => {
    if (live && pages) inboxStore.check(all ? ["unread", "all"] : ["unread"], news);
  }, [owner, live, pages, all, news]);
  useEffect(() => {
    if (!live) return;
    if (visible) void inboxStore.load("invitations");
    else inboxStore.check(["invitations"], "start");
  }, [owner, live, visible]);

  const state = useSyncExternalStore(inboxStore.subscribe, inboxStore.read);
  return live && state.owner === owner ? state : NOBODY;
}

/** For the switch and for the tab, so that both always say the same. */
export function countOf(w: Workspace, { data, refused, at }: InboxState): number {
  const work = liveWork(w);
  if (!work || refused.size) return 0;
  const total = unreadNotificationCount(work);
  // Until the first answer: the number that came with the work
  if (!data.items && !data.unread && !data.chat) return total;
  const moment = { company: w.company, zone: HOME_ZONE, now: new Date(at), me: work.me.id, people: [] };
  const paged = hasPages(work);
  return inboxNumber(
    {
      items: data.items ?? [],
      done: [],
      updates: paged ? (data.unread?.rows ?? []) : (work.notifications ?? []),
      chat: data.chat?.items ?? [],
      invitations: data.invitations ?? [],
    },
    moment,
    paged ? { total, more: !data.unread || !!data.unread.next } : undefined,
  );
}

const NO_ROWS: InboxRows = { answer: [], updates: [], later: [], done: [] };

/** What the server did not give. The other parts still show. */
export type InboxPart = "items" | "updates" | "chat" | "invitations" | "done";
export type MarkAllResult = "read" | "some" | "failed" | "offline";

/**
 * @param visible the page is open and the app is in front.
 * @param now for "2 days late" and for what is set to later.
 */
export function useInbox(view: InboxView, visible: boolean, now: Date) {
  const w = useWorkspace();
  const state = useInboxState(visible, view);
  const { data, failed } = state;
  const refused = state.refused.size > 0;
  const work = liveWork(w);
  const owner = ownerOf(w);
  const paged = hasPages(work);
  const saved = work ? null : (w.saved?.inbox?.data ?? null);
  const updatesSource = view === "all" ? "all" : "unread";

  const rows = useMemo(() => {
    const source = homeSource(w);
    if (!source || refused || (!work && !saved)) return NO_ROWS;
    const page = data[updatesSource];
    const shown: InboxData = work
      ? {
          items: data.items ?? [],
          done: page?.next ? [] : (data.done?.rows ?? []), // the last group: after all updates
          updates: paged ? (page?.rows ?? []) : newestFirst(work.notifications ?? []),
          chat: data.chat?.items ?? [],
          invitations: data.invitations ?? [],
        }
      : { items: saved?.rows ?? [], done: [], updates: saved?.updates ?? [], chat: [], invitations: [] };
    return inboxRows(
      shown,
      {
        company: w.company,
        zone: source.zone,
        now,
        me: source.me.id,
        people: source.people,
        tasks: source.tasks,
        expenses: work?.expenses ?? [],
        chats: work ? w.conversations : (w.saved?.chats?.data.rows ?? []),
      },
      view,
      !!page?.next,
    );
  }, [w, work, saved, data, refused, paged, updatesSource, view, now]);

  // Which parts must be there before the list shows, and which of them did not come
  const needed: [InboxPart, InboxSource][] = [
    ["items", "items"],
    ...(paged ? [["updates", updatesSource] as [InboxPart, InboxSource]] : []),
    ["chat", "chat"],
    ...(view === "all" ? [["done", "done"] as [InboxPart, InboxSource]] : []),
  ];
  const waiting = needed.some(([, source]) => !data[source] && !failed.has(source));
  const broken = [...needed, ["invitations", "invitations"] as [InboxPart, InboxSource]].filter(
    ([, source]) => !data[source] && failed.has(source),
  );
  const status: "loading" | "ready" | "refused" | "failed" = !work
    ? saved
      ? "ready"
      : w.error
        ? "failed"
        : "loading"
    : refused
      ? "refused"
      : waiting
        ? "loading"
        : needed.every(([, source]) => !data[source])
          ? "failed"
          : "ready";

  const page = data[updatesSource];
  const olderSource: PagedSource | null = !work
    ? null
    : paged && page?.next
      ? updatesSource
      : view === "all" && data.done?.next
        ? "done"
        : null;

  async function mark(marks: InboxRow["marks"]) {
    if (!work || !(marks.work.length || marks.chat.length)) return;
    const [ofWork, ofChat] = await Promise.allSettled([
      marks.work.length
        ? client.request(`${rootOf(w.company)}/notifications/read`, "POST", { ids: marks.work })
        : Promise.resolve(),
      marks.chat.length ? markNotificationsRead(w.company, marks.chat) : Promise.resolve(),
    ]);
    // Not marked: the row stays unread, and the next tap tries again
    inboxStore.markRead(owner, {
      work: ofWork.status === "fulfilled" ? marks.work : [],
      chat: ofChat.status === "fulfilled" ? marks.chat : [],
    });
    if (marks.work.length && ofWork.status === "fulfilled") await w.refresh("attention").catch(() => undefined);
  }

  return {
    /** The access is checked. If not, this is the copy of the phone. */
    live: !!work,
    /** The copy has no updates: another page of the app wrote it. */
    savedWithoutUpdates: !!saved && !saved.updates,
    status,
    rows,
    number: work && !refused && (data.items || data.unread || data.chat) ? countOf(w, state) : null,
    broken: broken.map(([part]) => part),
    invitations: data.invitations ?? [],
    pause: data.chat?.dnd ?? null,
    older: state.older,
    more: !!olderSource,

    loadOlder() {
      if (olderSource) void inboxStore.older(olderSource);
    },
    /** The whole page: it shows "Loading" again. */
    retryAll() {
      if (work) inboxStore.startAgain(needed.map(([, source]) => source));
      else void w.retryCompanyAccess().catch(() => undefined); // the page shows its error
    },
    /** One part, while the others stay. False: it did not work again. */
    async retry(part: InboxPart): Promise<boolean> {
      const sources = broken.flatMap(([one, source]) => (one === part ? [source] : []));
      await Promise.all(sources.map((source) => inboxStore.load(source)));
      return !sources.some((source) => inboxStore.read().failed.has(source));
    },
    readAgain: (source: "chat" | "invitations") => inboxStore.again(source),
    /** After Later, Hand over or Remove. What cannot be read now comes with the next beat. */
    itemsChanged(row: InboxRow, action?: AttentionTransitionInput["action"]) {
      // Its update was hidden behind the item. Without the mark it would come up as something new
      if (action === "resolve" || action === "route") void mark(row.marks);
      void inboxStore.again("items");
      if (data.done) void inboxStore.again("done");
      void w.refresh("attention").catch(() => undefined);
    },
    async reload() {
      if (!work) return w.retryCompanyAccess();
      await Promise.all([
        w.refresh("attention"),
        ...[...needed.map(([, source]) => source), "invitations" as const].map((source) => inboxStore.load(source)),
      ]);
    },

    open(row: InboxRow) {
      const { route } = row;
      if (route) {
        // In a call that is open the lobby opens there
        const shown =
          route.pathname === "/meeting/[id]" &&
          route.params.panel === "lobby" &&
          openActiveMeetingLobby({
            company: w.company,
            meetingId: route.params.id,
            occurrenceId: route.params.occurrence,
          });
        if (!shown) {
          // Choosing a chat stops all running requests, so the mark is sent after it
          if (work && route.pathname === "/chat/[id]") w.select(route.params.id);
          router.push(route);
        }
      }
      void mark(row.marks);
    },

    /** Only updates. What needs an answer stays (G-INBOX-D03). */
    async markAll(): Promise<MarkAllResult> {
      if (!work) return "offline";
      const center = data.chat;
      const unread = center?.items.filter((one) => !one.read) ?? [];
      const chat = unread.filter((one) => CHAT_REASONS[one.reason].part === "update").map(({ eventId }) => eventId);
      const through = data.unread?.snapshot;
      if (paged && !through) return "failed"; // without it the server would also mark what nobody saw
      const [ofWork, ofChat] = await Promise.allSettled([
        client.request(`${rootOf(w.company)}/notifications/read`, "POST", { ids: [], ...(through ? { through } : {}) }),
        // Invitations to meetings are in the same list of the server, so "all" is only right without them
        chat.length ? markNotificationsRead(w.company, chat.length === unread.length ? undefined : chat) : Promise.resolve(),
      ]);
      const workRead = ofWork.status === "fulfilled";
      const chatRead = ofChat.status === "fulfilled";
      inboxStore.markRead(owner, { work: workRead ? "all" : [], chat: chatRead ? chat : [] });
      if (workRead) void w.refresh("attention").catch(() => undefined);
      if (workRead && chatRead && center) return "read";
      if (workRead || (chatRead && chat.length)) return "some";
      return ofWork.status === "rejected" && statusOf(ofWork.reason) === 0 ? "offline" : "failed";
    },
  };
}
export type Inbox = ReturnType<typeof useInbox>;

const newestFirst = (rows: readonly WorkUpdate[]) =>
  [...rows].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
