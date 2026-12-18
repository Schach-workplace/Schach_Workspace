// T022.01–.03 (native parity with frontend ThreadControls/ThreadList): the
// open thread's follow state, unread replies and forum topic state, and the
// room's thread (forum topic) list with following, tag and status filters.
// Every action is checked again by the server; the controls only reflect the
// reader's summary (canFollow, canEdit) and the server's scoped list.
import { attributedAuthor } from "../../shared/communication/attribution";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, Box } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import {
  DEFAULT_THREAD_FILTER,
  THREAD_CHANGED_TEXT,
  THREAD_LIST_INCOMPLETE_TEXT,
  appendThreadPage,
  followControl,
  followStateLabel,
  parseThreadList,
  parseThreadSummary,
  replyCountLabel,
  threadActionPath,
  threadListPath,
  threadUnreadLabel,
  toggleTopicTag,
  type ThreadFilter,
  type ThreadListRow,
  type ThreadSummary,
} from "../../shared/communication/threads";
import { externalAuthorName } from "../../shared/communication/externalChannels";
import type { Message } from "./Workspace";

type Command = <T>(path: string, method: string, body?: unknown) => Promise<T>;

const row = { flexDirection: "row", flexWrap: "wrap", gap: 8 } as const;

export function NativeThreadControls({
  summary,
  offeredTags,
  command,
  onSummary,
}: {
  summary: ThreadSummary | null;
  offeredTags: string[];
  /** Runs a request relative to the conversation root. */
  command: Command;
  onSummary: (summary: ThreadSummary) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!summary) return null;
  const follow = followControl(summary);
  const unread = threadUnreadLabel(summary.unread);
  const state = followStateLabel(summary);
  const rootId = summary.rootId;
  async function act(path: string, method: string, body: unknown) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await command<{ thread?: unknown }>(path, method, body);
      const next = parseThreadSummary(result?.thread);
      if (next) onSummary(next);
    } catch (e) {
      setError((e as Error).message);
      // Someone else changed the topic first: show its current state so the
      // next action starts from the latest revision (web parity).
      if ((e as { status?: number }).status === 409) {
        try {
          const latest = await command<{ thread?: unknown }>(threadActionPath(rootId), "GET");
          const next = parseThreadSummary(latest?.thread);
          if (next) {
            onSummary(next);
            setError(THREAD_CHANGED_TEXT);
          }
        } catch {
          // Keep the conflict message; the periodic refresh catches up.
        }
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <Box accessibilityLabel="Thread status" style={{ gap: 6, marginBottom: 8 }}>
      <Text style={ui.subtitle}>
        {replyCountLabel(summary.replyCount)}
        {state ? ` · ${state}` : ""}
        {summary.forum && summary.resolved ? " · Resolved" : ""}
      </Text>
      {!!unread && (
        <Text accessibilityLiveRegion="polite" style={ui.name}>
          {unread}
        </Text>
      )}
      <Box style={row}>
        {follow && (
          <Action
            title={follow.label}
            selected={follow.pressed}
            busy={busy}
            onPress={() =>
              void act(threadActionPath(rootId, "follow"), "POST", { following: follow.next })
            }
          />
        )}
        {summary.forum && summary.canEdit && (
          <Action
            title={summary.resolved ? "Reopen topic" : "Mark resolved"}
            selected={summary.resolved}
            busy={busy}
            onPress={() =>
              void act(threadActionPath(rootId), "PATCH", {
                expectedRevision: summary.revision,
                resolved: !summary.resolved,
              })
            }
          />
        )}
      </Box>
      {summary.forum && (summary.tags.length > 0 || (summary.canEdit && offeredTags.length > 0)) && (
        <Box accessibilityLabel="Topic tags" style={row}>
          {summary.canEdit
            ? offeredTags.map((tag) => {
                const on = summary.tags.includes(tag);
                return (
                  <Action
                    key={tag}
                    title={tag}
                    accessibilityLabel={`Topic tag ${tag}${on ? ", applied" : ""}`}
                    selected={on}
                    busy={busy}
                    onPress={() =>
                      void act(threadActionPath(rootId), "PATCH", {
                        expectedRevision: summary.revision,
                        tags: toggleTopicTag(summary.tags, tag, offeredTags),
                      })
                    }
                  />
                );
              })
            : summary.tags.map((tag) => (
                <Text key={tag} style={ui.metadata}>
                  #{tag}
                </Text>
              ))}
        </Box>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={ui.error}>
          {error}
        </Text>
      )}
    </Box>
  );
}

export function NativeThreadList({
  forum,
  forumTags,
  command,
  names,
  preview,
  onOpen,
}: {
  forum: boolean;
  forumTags: string[];
  command: Command;
  names: Record<string, string>;
  preview: (m: Message) => string;
  onOpen: (root: Message) => void;
}) {
  const [filter, setFilter] = useState<ThreadFilter>(DEFAULT_THREAD_FILTER);
  const [rows, setRows] = useState<ThreadListRow<Message>[]>([]);
  const [cursor, setCursor] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [complete, setComplete] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);
  const load = useRef<(next: ThreadFilter, after?: string) => Promise<void>>(async () => {});
  load.current = async (next, after = "") => {
    const id = ++request.current;
    setBusy(true);
    setError("");
    try {
      const page = parseThreadList<Message>(await command(threadListPath(next, after), "GET"));
      if (id !== request.current) return;
      setRows((current) => (after ? appendThreadPage(current, page) : page.threads));
      setCursor(page.cursor ?? "");
      setHasMore(!!page.hasMore);
      setComplete(page.complete !== false);
      setLoaded(true);
    } catch (e) {
      if (id !== request.current) return;
      // A failed first page shows nothing stale.
      if (!after) setRows([]);
      setError((e as Error).message);
    } finally {
      if (id === request.current) setBusy(false);
    }
  };
  useEffect(() => {
    void load.current(filter);
    return () => {
      request.current++;
    };
  }, [filter]);
  const noun = forum ? "topics" : "threads";
  return (
    <Box style={{ gap: 8 }}>
      <Box accessibilityLabel={`Filter ${noun}`} style={row}>
        <Action
          title={`All ${noun}`}
          selected={!filter.following}
          onPress={() => setFilter({ ...filter, following: false })}
        />
        <Action
          title="Following"
          selected={filter.following}
          onPress={() => setFilter({ ...filter, following: true })}
        />
      </Box>
      {forum && (
        <Box accessibilityLabel="Filter by status" style={row}>
          {(
            [
              ["", "Any status"],
              ["false", "Open"],
              ["true", "Resolved"],
            ] as const
          ).map(([value, label]) => (
            <Action
              key={label}
              title={label}
              selected={filter.resolved === value}
              onPress={() => setFilter({ ...filter, resolved: value })}
            />
          ))}
        </Box>
      )}
      {forum && forumTags.length > 0 && (
        <Box accessibilityLabel="Filter by tag" style={row}>
          <Action
            title="Any tag"
            selected={!filter.tag}
            onPress={() => setFilter({ ...filter, tag: "" })}
          />
          {forumTags.map((tag) => (
            <Action
              key={tag}
              title={tag}
              accessibilityLabel={`Tag ${tag}`}
              selected={filter.tag === tag}
              onPress={() => setFilter({ ...filter, tag })}
            />
          ))}
        </Box>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={ui.error}>
          {error}
        </Text>
      )}
      {loaded && !complete && <Text style={ui.subtitle}>{THREAD_LIST_INCOMPLETE_TEXT}</Text>}
      {loaded && !rows.length && !error && (
        <Text style={ui.subtitle}>
          {filter.following ? `You are not following any ${noun} here.` : `No ${noun} yet.`}
        </Text>
      )}
      {rows.map((item) => {
        const unread = threadUnreadLabel(item.unread);
        const state = followStateLabel(item);
        const author = item.root.external
          ? externalAuthorName(item.root.external)
          : attributedAuthor(names[item.root.senderId] ?? "Company member", item.root.automation);
        const text = preview(item.root);
        return (
          <Pressable
            key={item.rootId}
            accessibilityRole="button"
            accessibilityLabel={`Open ${forum ? "topic" : "thread"} by ${author}: ${text}. ${replyCountLabel(item.replyCount)}${unread ? ", " + unread : ""}${item.resolved ? ", resolved" : ""}`}
            onPress={() => onOpen(item.root)}
            style={[ui.quote, { gap: 2 }]}
          >
            <Text style={ui.name}>{author}</Text>
            <Text style={ui.body} numberOfLines={2}>
              {text}
            </Text>
            <Text style={ui.metadata}>
              {replyCountLabel(item.replyCount)}
              {state ? ` · ${state}` : ""}
              {item.resolved ? " · Resolved" : ""}
              {item.tags.length ? " · " + item.tags.map((tag) => "#" + tag).join(" ") : ""}
            </Text>
            {!!unread && <Text style={ui.name}>{unread}</Text>}
          </Pressable>
        );
      })}
      {hasMore && (
        <Action
          title={busy ? `Loading more ${noun}…` : `Load more ${noun}`}
          disabled={busy}
          onPress={() => void load.current(filter, cursor)}
        />
      )}
    </Box>
  );
}
