import { webEnv } from '@/webEnv';
import { useCallback, useEffect, useRef, useState } from 'react';
import { communicationRequest, streamURL } from './api';
import type { Conversation, Member, Message } from './types';
import { ApiError } from '../data/api';
import { watchAway } from '../data/away';
import {
  ConversationHistory,
  authorizedSource,
  replayRecovery,
  type HistoryCheckpoint,
} from './history';
import { isCallEventKind, requiresSafeResync } from '../../../shared/communication/events';
import type { RealtimeHint, RealtimeSync } from '../../../shared/communication/realtime';
import { ReceiptReporter, syncChanges } from '../../../shared/communication/receipts';
import { acquireRealtime, type RealtimeLease } from './realtime';
import { registerWebDevice } from './webDevice';
import { offlineStore } from '../../../shared/communication/offline';
import { NAV_PATH } from '../../../shared/communication/spaces';
import {
  clearConversationDrafts,
  clearDraftSources,
  readHistoryPosition,
  readReplayCheckpoint,
  writeHistoryPosition,
  writeReplayCheckpoint,
} from './drafts';
export function useCommunication(company: string, user: string, enabled = true, fixedConversationId?: string) {
  // Call chat follows one room independently of the workspace navigation.
  const fixed = fixedConversationId !== undefined;
  const key = JSON.stringify([company, user, fixedConversationId]);
  const navigationScope = {
    serverOrigin: webEnv.VITE_API_URL || window.location.origin,
    companyId: company,
    userId: user,
    conversationId: '$navigation',
  };
  const live = useRef(key);
  live.current = key;
  const generation = useRef(0);
  const listGeneration = useRef(0);
  const engine = useRef<ConversationHistory<Message> | null>(null);
  const fixedPolicy = useRef<{ key: string; policy: string } | null>(null);
  const metaRef = useRef<{ conversation: Conversation; members: Member[] } | null>(null);
  const [scope, setScope] = useState(key);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [navigationSelected, setSelected] = useState('');
  const selected = fixedConversationId ?? navigationSelected;
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(false);
  const [callRevision, setCallRevision] = useState(0);
  const [privacyEpoch, setPrivacyEpoch] = useState(0);
  const privacyRevision = useRef(0);
  const advancePrivacy = () => setPrivacyEpoch(++privacyRevision.current);
  const [listCursor, setListCursor] = useState('');
  const [listHasMore, setListHasMore] = useState(false);
  const [olderBusy, setOlderBusy] = useState(false);
  const [foreground, setForeground] = useState(document.visibilityState !== 'hidden');
  const commands = useRef(new Set<AbortController>());
  const [changedSources, setChangedSources] = useState({
    revision: 0,
    ids: [] as string[],
    versions: {} as Record<string, number>,
  });
  // Hidden for the whole limit, or opened in a hidden tab: nothing of the company may show.
  const away = useRef(!foreground);
  const resume = useRef(() => {});
  useEffect(
    () =>
      watchAway({
        left: () => {
          away.current = true;
          generation.current++;
          listGeneration.current++;
          for (const request of commands.current) request.abort();
          engine.current?.dispose();
          engine.current = null;
          setConversations([]);
          setMessages([]);
          setConversation(null);
          setMembers([]);
          setConnected(false);
          setForeground(false);
        },
        // After a short absence the page stands as it was. The chat asks for its access and for news behind it.
        back: (cleared) => {
          away.current = false;
          setForeground(true);
          if (!cleared) resume.current();
        },
      }),
    [key],
  );
  // T017.04: counters that move when another device of this user read
  // something (readSync) or when receipts this user may see changed.
  const [readSync, setReadSync] = useState(0);
  const [receiptSync, setReceiptSync] = useState(0);
  useEffect(() => {
    if (!enabled || !foreground || !company || !user || typeof WebSocket === 'undefined') return;
    const lease = acquireRealtime(company, user);
    if (!lease) return;
    // Baseline: the shared socket's last frame, if it was reused.
    let last: RealtimeSync | null = lease.connection.sync ?? null;
    const stop = lease.connection.onSync((sync) => {
      if (live.current !== key) return;
      const changed = syncChanges(last, sync);
      last = sync;
      if (changed.read) setReadSync((n) => n + 1);
      if (changed.receipts) setReceiptSync((n) => n + 1);
    });
    return () => {
      stop();
      lease.release();
    };
  }, [key, enabled, company, user, foreground]);
  // T017.01: this device's applied watermark per room, coalesced and
  // monotonic. Delivery only: it never marks anything read.
  const receipts = useRef<ReceiptReporter | null>(null);
  useEffect(() => {
    if (!enabled || !company || !user) return;
    let device: Promise<string> | null = null;
    const reporter = new ReceiptReporter(async (update) => {
      device ??= registerWebDevice(user);
      let deviceId: string;
      try {
        deviceId = await device;
      } catch {
        // Without a device there is no delivery receipt; drop, do not retry.
        throw Object.assign(new Error('No device registration.'), { status: 400 });
      }
      if (live.current !== key || update.applied === undefined) return;
      return communicationRequest<{ applied: number; read: number }>(company, '/connect/v2/receipts', {
        method: 'POST',
        body: { deviceId, conversationId: update.conversationId, applied: update.applied },
      });
    });
    receipts.current = reporter;
    return () => {
      reporter.dispose();
      if (receipts.current === reporter) receipts.current = null;
    };
  }, [key, enabled, company, user]);
  const syncRef = useRef<() => Promise<void>>(async () => {});
  const refresh = useCallback(async () => syncRef.current(), []);
  const refreshListLatest = useRef<() => Promise<void>>(async () => {});
  // T024: a queued send the server just stored appears in the open room.
  useEffect(
    () =>
      offlineStore.onDelivered((item) => {
        if (item.companyId === company && item.userId === user && item.conversationId === selected)
          void syncRef.current();
      }),
    [company, user, selected],
  );
  useEffect(() => {
    generation.current++;
    listGeneration.current++;
    setScope(key);
    if (!fixed) setSelected(readHistoryPosition(navigationScope)?.anchorId ?? '');
    setConversations([]);
    setMessages([]);
    setConversation(null);
    setMembers([]);
    setListCursor('');
    setListHasMore(false);
    const current = listGeneration.current;
    const abort = new AbortController();
    if (!fixed && enabled && foreground && company && user)
      communicationRequest<{ conversations: Conversation[]; cursor: string; hasMore: boolean }>(
        company,
        '/conversations',
        { signal: abort.signal },
      )
        .then((v) => {
          if (current === listGeneration.current && live.current === key) {
            setConversations(v.conversations);
            setListCursor(v.cursor);
            setListHasMore(v.hasMore);
          }
        })
        .catch((e) => {
          if (e.name !== 'AbortError' && current === listGeneration.current) setError(e.message);
        });
    return () => {
      abort.abort();
      generation.current++;
      listGeneration.current++;
    };
  }, [key, enabled, company, user, foreground, fixed]);
  useEffect(() => {
    const current = ++generation.current;
    let disposed = false;
    const abort = new AbortController();
    let socket: WebSocket | undefined;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let overflow = false;
    // T016.03: the room policy key the applied checkpoint is valid under.
    let policy = '';
    // One immediate re-snapshot after a replay rejection (T016.04); local to
    // this effect run, so each room and remount gets its own.
    let resnapshot = false;
    // The history of this run holds a first answer. Hiding the tab can cut the first load short.
    let loaded = false;
    let lane: Promise<void> = Promise.resolve();
    let pending: Promise<void> | null = null;
    const active = () =>
      !disposed &&
      document.visibilityState !== 'hidden' &&
      current === generation.current &&
      live.current === key;
    setMessages([]);
    setConversation(null);
    setMembers([]);
    setConnected(false);
    setHasMore(false);
    metaRef.current = null;
    engine.current = null;
    setChangedSources({ revision: 0, ids: [], versions: {} });
    if (!enabled || !foreground || !selected) {
      syncRef.current = async () => {};
      resume.current = () => {
        if (enabled && foreground) void refreshListLatest.current().catch(() => {});
      };
      return () => {
        disposed = true;
        abort.abort();
      };
    }
    const root = `/conversations/${selected}`;
    const draftScope = {
      serverOrigin: webEnv.VITE_API_URL || window.location.origin,
      companyId: company,
      userId: user,
      conversationId: selected,
    };
    const hide = () => {
      if (!active()) return;
      setMessages([]);
      setConversation(null);
      setMembers([]);
      setConnected(false);
    };
    const boundary = () => {
      hide();
      clearConversationDrafts(company, user, selected);
      metaRef.current = null;
      engine.current?.dispose();
      engine.current = null;
      advancePrivacy();
    };
    const create = () => {
      const h = new ConversationHistory<Message>(
        (path) => communicationRequest(company, root + path, { signal: abort.signal }),
        (ids) => {
          if (!active() || engine.current !== h) return;
          if (ids.length) {
            setChangedSources((old) => ({
              revision: old.revision + 1,
              ids: [...new Set([...old.ids, ...ids])],
              versions: {
                ...old.versions,
                ...Object.fromEntries(ids.map((id) => [id, old.revision + 1])),
              },
            }));
            clearDraftSources(company, user, selected, ids);
            advancePrivacy();
          }
          setMessages([...h.messages]);
          setHasMore(h.hasMore);
        },
        { resolveSources: true },
      );
      engine.current = h;
      return h;
    };
    const check = async () => {
      const meta = await communicationRequest<{
        conversation: Conversation;
        members: Member[];
        permissions?: Conversation['permissions'];
      }>(company, root, { signal: abort.signal });
      if (!active()) return null;
      // T019: the room's rights travel with the conversation object.
      if (meta.permissions) meta.conversation = { ...meta.conversation, permissions: meta.permissions };
      const old = metaRef.current;
      const own = (m: Member[]) => m.find((x) => x.userId === user);
      const a = old && own(old.members),
        b = own(meta.members);
      if (
        old &&
        (old.conversation.version !== meta.conversation.version ||
          a?.epoch !== b?.epoch ||
          a?.role !== b?.role ||
          a?.historyFromSequence !== b?.historyFromSequence)
      ) {
        boundary();
      }
      const policyKey = JSON.stringify([
        meta.conversation.version,
        b?.epoch,
        b?.role,
        b?.historyFromSequence,
      ]);
      const previousPolicy = fixed
        ? (fixedPolicy.current?.key === key ? fixedPolicy.current.policy : undefined)
        : readHistoryPosition(draftScope)?.policyKey;
      if (previousPolicy && previousPolicy !== policyKey) boundary();
      if (fixed) fixedPolicy.current = { key, policy: policyKey };
      else writeHistoryPosition(draftScope, { policyKey });
      policy = policyKey;
      metaRef.current = meta;
      return meta;
    };
    const perform = async () => {
      if (!active() || document.visibilityState === 'hidden') return;
      try {
        const meta = await check();
        if (!meta || !active()) return;
        let h = engine.current;
        if (h && !loaded) {
          h.dispose();
          h = null;
        }
        if (!h) {
          loaded = false;
          h = create();
          const saved = fixed ? null : readReplayCheckpoint<HistoryCheckpoint<Message>>(draftScope, policy);
          if (saved) await h.resume(saved);
          else await h.bootstrap();
        } else {
          if (overflow) {
            await h.reconcileLoadedRange();
            overflow = false;
          }
          await h.sync();
        }
        loaded = true;
        if (!active()) return;
        if (!fixed) writeReplayCheckpoint(draftScope, policy, h.checkpoint());
        resnapshot = false;
        const applied = h.messages.reduce((top, m) => Math.max(top, m.sequence), 0);
        if (applied > 0) receipts.current?.note(selected, { applied });
        setConversation(meta.conversation);
        // T019: keep the list row (placement, details) in step with the room.
        setConversations((list) =>
          list.map((c) =>
            c.id === meta.conversation.id && c.version !== meta.conversation.version
              ? { ...c, ...meta.conversation, peerName: meta.conversation.peerName ?? c.peerName }
              : c,
          ),
        );
        setMembers(meta.members);
        setMessages([...h.messages]);
        setHasMore(h.hasMore);
        setError('');
      } catch (e) {
        if (!active() || (e as Error).name === 'AbortError') return;
        const recovery = replayRecovery(e);
        if (recovery === 'snapshot') {
          // Position only (expired, gap, too far behind, signature or key
          // mismatch): the read was authorized, so drafts and the view stay.
          // Drop the engine and checkpoint and load a fresh snapshot once.
          engine.current?.dispose();
          engine.current = null;
          if (!fixed) writeReplayCheckpoint(draftScope, policy, null);
          if (!resnapshot) {
            resnapshot = true;
            setTimeout(() => void schedule(), 0);
            return;
          }
          setError((e as Error).message);
          return;
        }
        if (recovery === null) resnapshot = false;
        if (
          e instanceof ApiError &&
          ([401, 403, 404].includes(e.status) || recovery === 'boundary')
        ) {
          boundary();
          if ([401, 403, 404].includes(e.status)) {
            listGeneration.current++;
            setConversations((old) => old.filter((c) => c.id !== selected));
          } else if (!resnapshot) {
            // An authorization boundary (another user, session or company,
            // rejoin, access or policy change): drafts and checkpoint are
            // cleared; load a full authorized snapshot now.
            resnapshot = true;
            setTimeout(() => void schedule(), 0);
            return;
          }
        }
        setError((e as Error).message);
      }
    };
    const schedule = () => {
      if (pending) return pending;
      const p = lane.catch(() => {}).then(perform);
      lane = p;
      pending = p;
      void p
        .finally(() => {
          if (pending === p) pending = null;
        })
        .catch(() => {});
      return p;
    };
    syncRef.current = schedule;
    void schedule();
    // One handler for v1 room-stream hints and v2 company-socket hints:
    // both carry only IDs and kinds; the payload is always refetched.
    const handle = (hint: RealtimeHint, seen: { last: number }) => {
      if (
        hint.conversationId !== selected ||
        !['ready', 'changed', 'refetch_required'].includes(hint.kind)
      )
        return;
      if (hint.kind === 'refetch_required') {
        overflow = true;
        hide();
      } else if (hint.kind === 'changed') {
        if (!Number.isSafeInteger(hint.eventSequence) || hint.eventSequence! <= seen.last) return;
        seen.last = hint.eventSequence!;
      }
      if (!fixed) window.dispatchEvent(
        new CustomEvent('schach-work-event', {
          detail: { company, user, kind: hint.eventKind ?? hint.kind },
        }),
      );
      // Every call transition, including the terminal call_missed (C06),
      // and any unrecognised kind refreshes call state.
      if (
        hint.kind !== 'changed' ||
        isCallEventKind(hint.eventKind ?? '') ||
        requiresSafeResync(hint.eventKind ?? '')
      ) {
        setCallRevision((revision) => revision + 1);
      }
      void schedule();
    };
    // v1 fallback: the per-conversation stream (servers without gateway v2).
    const connect = () => {
      if (!active() || document.visibilityState === 'hidden') return;
      socket = new WebSocket(streamURL(company, selected));
      const seen = { last: 0 };
      socket.onopen = () => {
        if (active()) setConnected(true);
      };
      socket.onmessage = (e) => {
        if (!active()) return;
        try {
          handle(JSON.parse(String(e.data)) as RealtimeHint, seen);
        } catch {}
      };
      socket.onclose = (e) => {
        if (disposed) return;
        socket = undefined;
        // Hidden: the return connects again.
        if (!active()) return;
        setConnected(false);
        if (e.code === 1008) {
          hide();
          overflow = true;
          void schedule();
        }
        reconnect = setTimeout(connect, 2000);
      };
      socket.onerror = () => socket?.close();
    };
    // v2 (T015): follow this room on the shared company socket; it
    // reconnects with backoff itself and turns revocation into
    // refetch_required hints. A 404 or failed upgrade falls back to v1.
    let lease: RealtimeLease | null = null;
    const stops: (() => void)[] = [];
    const fallback = () => {
      if (!lease) return;
      for (const stop of stops.splice(0)) stop();
      lease.release();
      lease = null;
      connect();
    };
    if (typeof WebSocket !== 'undefined') {
      lease = acquireRealtime(company, user);
      if (!lease || lease.connection.status === 'unavailable') {
        lease?.release();
        lease = null;
        connect();
      } else {
        const connection = lease.connection;
        const seen = { last: 0 };
        stops.push(
          connection.subscribe(selected, (hint) => {
            if (active()) handle(hint, seen);
          }),
          connection.onStatus((status) => {
            if (!active()) return;
            if (status === 'unavailable') return fallback();
            setConnected(status === 'open');
          }),
        );
        if (connection.status === 'open') setConnected(true);
      }
    }
    const poll = setInterval(() => void schedule(), 15000);
    // Back after a short absence. What the connection told meanwhile was left alone, so its state is read again.
    resume.current = () => {
      if (!active()) return;
      if (!lease) {
        if (!socket && typeof WebSocket !== 'undefined') {
          clearTimeout(reconnect);
          connect();
        }
      } else if (lease.connection.status === 'unavailable') fallback();
      else setConnected(lease.connection.status === 'open');
      void schedule();
      void refreshListLatest.current().catch(() => {});
    };
    return () => {
      disposed = true;
      resume.current = () => {};
      abort.abort();
      clearInterval(poll);
      if (reconnect) clearTimeout(reconnect);
      socket?.close();
      for (const stop of stops.splice(0)) stop();
      lease?.release();
      engine.current?.dispose();
      engine.current = null;
      generation.current++;
      // The one immediate re-snapshot belongs to this room and run only.
      resnapshot = false;
    };
  }, [company, user, selected, enabled, key, foreground, fixed]);
  const command = async <T,>(path: string, body: unknown, method = 'POST'): Promise<T> => {
    const current = generation.current;
    const inForeground = () => document.visibilityState !== 'hidden';
    // The navigation snapshot belongs to the company, even as the selected room initializes.
    const companyNavigation = method === 'GET' && path === NAV_PATH;
    const stillCurrent = () => live.current === key && (companyNavigation || current === generation.current) &&
      (!fixed || privacyRevision.current === privacyEpoch);
    const looksUpCallBreakouts = method === 'GET' && /^\/calls\/[^/]+\/breakouts$/.test(path);
    if (!stillCurrent() || !inForeground()) throw Error('Company changed or backgrounded.');
    const abort = new AbortController();
    commands.current.add(abort);
    try {
      const read = (p: string) =>
        communicationRequest<T>(company, p, { method, body, signal: abort.signal });
      const source =
        method === 'GET' &&
        /^\/conversations\/[^/]+\/messages\/[^/]+\/thread(\?cursor=[^&/?]+)?$/.test(path);
      const result = source
        ? await authorizedSource<T>(read, path, path.split('/messages/')[0])
        : await read(path);
      if (!stillCurrent())
        throw Error('Company or conversation changed.');
      const canonical = (result as { message?: Message })?.message;
      if (canonical && canonical.conversationId === selected)
        await engine.current?.merge([canonical]);
      if (method !== 'GET' && !path.endsWith('/read')) await refresh();
      // Sent, then another tab for a moment: the answer still counts.
      if (!stillCurrent() || away.current)
        throw Error('Company or conversation changed.');
      return result;
    } catch (e) {
      if (
        current === generation.current &&
        live.current === key &&
        e instanceof ApiError &&
        // Direct calls have no breakout view. A missing view says nothing about chat access.
        (e.status === 401 || e.status === 403 || (e.status === 404 && !looksUpCallBreakouts))
      ) {
        listGeneration.current++;
        setConversations((old) => old.filter((c) => c.id !== selected));
        clearConversationDrafts(company, user, selected);
        setMessages([]);
        setConversation(null);
        setMembers([]);
        engine.current?.dispose();
        engine.current = null;
        advancePrivacy();
      }
      throw e;
    } finally {
      commands.current.delete(abort);
    }
  };
  const loadMore = async () => {
    if (olderBusy) return;
    setOlderBusy(true);
    try {
      await engine.current?.older();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOlderBusy(false);
    }
  };
  const refreshList = async () => {
    if (fixed) return;
    const current = listGeneration.current;
    const v = await communicationRequest<{
      conversations: Conversation[];
      cursor: string;
      hasMore: boolean;
    }>(company, '/conversations');
    if (current !== listGeneration.current || live.current !== key) return;
    setConversations(v.conversations);
    setListCursor(v.cursor);
    setListHasMore(v.hasMore);
  };
  refreshListLatest.current = refreshList;
  const loadMoreConversations = async () => {
    if (fixed) return;
    const current = listGeneration.current;
    const v = await communicationRequest<{
      conversations: Conversation[];
      cursor: string;
      hasMore: boolean;
    }>(company, '/conversations?cursor=' + encodeURIComponent(listCursor));
    if (current !== listGeneration.current || live.current !== key) return;
    setConversations((old) => [
      ...new Map([...old, ...v.conversations].map((c) => [c.id, c])).values(),
    ]);
    setListCursor(v.cursor);
    setListHasMore(v.hasMore);
  };
  return {
    conversations: scope === key ? conversations : [],
    selected: scope === key ? selected : '',
    select: (id: string) => {
      if (!fixed && live.current === key) {
        writeHistoryPosition(navigationScope, { anchorId: id });
        setSelected(id);
      }
    },
    conversation: scope === key ? conversation : null,
    members: scope === key ? members : [],
    messages: scope === key ? messages : [],
    error,
    connected,
    callRevision,
    privacyEpoch,
    changedSources,
    command,
    refresh,
    hasMore,
    loadMore,
    refreshList,
    listHasMore,
    loadMoreConversations,
    olderBusy,
    readSync,
    receiptSync,
  };
}
