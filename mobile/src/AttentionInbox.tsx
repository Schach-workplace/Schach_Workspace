import {
  ScreenHeading,
  FilterBar,
  Surface,
  EmptyState,
  StatusBadge,
  StatusNotice,
  mobileUI,
} from "./MobileUI";
import { useEffect, useRef, useState, useEffectEvent } from "react";
import { StyleSheet } from "react-native";
import { Pressable, Text, TextInput, Box } from "./GluestackUI";
import { router } from "expo-router";
import * as Crypto from "expo-crypto";
import { client, NativeApiError } from "./client";
import { attentionRoute } from "./attentionRoute";
import { useExecutionRead } from "./execution";
import {
  notificationHistoryPath, unreadNotificationCount, type NotificationFilter,
  type NotificationPage,
} from "../../shared/notificationHistory";
import { MyInvitations } from "./Invitations";
import { useWorkspace, styles, type WorkData } from "./Workspace";
import { Action, Sheet, ui } from "./ConnectUI";
import { conversationDisplayName as conversationName } from "../../shared/communication/identity";
import PersonPicker from "./PersonPicker";
import DeadlinePicker from "./DeadlinePicker";
import { useRamInput } from "./ramInput";
import { describeScheduleTime } from "../../shared/communication/scheduling";
import { companyDate, deadlineLocalTime, workDeadline, DeadlineChoiceError, formatWorkDate } from "./workDates";
import {
  attentionIntent,
  type AttentionView,
  type AttentionTransitionInput,
} from "../../shared/attention/types";
import { copy as copyStyle } from "./copy";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";

const inboxViews = [
  { value: "actions", label: "Action required" },
  { value: "notifications", label: "Notifications" },
  { value: "chat", label: "Chat updates" },
] as const;
type InboxView = (typeof inboxViews)[number]["value"];
const transitionLabels = {
  resolve: "Resolve",
  route: "Route",
  snooze: "Snooze",
  unsnooze: "Unsnooze",
};
const attentionStates = {
  open: "Open",
  resolved: "Resolved",
  routed: "Routed",
  superseded: "Superseded",
};
type Draft = {
  reason: string;
  recipientId: string;
  date: string;
  time: string;
  instant: string;
  reviewed: boolean;
  reviewVersion: number;
  attempt: AttentionTransitionInput | null;
};
const empty = (): Draft => ({
  reason: "",
  recipientId: "",
  date: "",
  time: "",
  instant: "",
  reviewed: false,
  reviewVersion: 0,
  attempt: null,
});
export default function AttentionInbox({
  sourceTaskId,
  view,
  onViewChange,
}: { sourceTaskId?: string; view?: InboxView; onViewChange?: (value: InboxView) => void } = {}) {
  const w = useWorkspace();
  const [localView, setLocalView] = useState<InboxView>("actions");
  const tab = view ?? localView;
  const showActions = !!sourceTaskId || tab === "actions";
  const [state, setState] = useState("open");
  const [decisions, setDecisions] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const [selected, setSelected] = useState<{
    id: string;
    action: AttentionTransitionInput["action"];
  } | null>(null);
  const scope = [
    sourceTaskId,
    w.company,
    w.session?.user.id,
    w.work?.readBasis,
    w.attentionEpoch,
    w.recordEpoch,
    w.foreground,
    state,
    decisions,
    epoch,
  ].join(":");
  const [loaded, setLoaded] = useState<{
    scope: string;
    items: AttentionView[];
  } | null>(null);
  const [error, setError] = useState("");
  const [cached, , purgeSelected] = useRamInput(
    "$attention:" + (selected?.id ?? ""),
    selected?.action ?? "",
    empty,
  );
  const purgeGone = useEffectEvent(() => {
    purgeSelected(cached);
    setSelected(null);
  });
  useEffect(() => {
    let active = true;
    const generation = client.generation;
    if (!showActions || !w.foreground || !w.company) return;
    (async () => {
      await Promise.resolve();
      if (!active) return;
      setError("");
      let cursor = "";
      const items: AttentionView[] = [];
      const seen = new Set<string>();
      do {
        const params = new URLSearchParams({
          state,
          decisionsOnly: String(decisions),
          limit: "100",
        });
        if (sourceTaskId) {
          params.set("sourceKind", "task");
          params.set("sourceId", sourceTaskId);
          params.set("kind", "blocker");
          params.set("state", "open");
          params.set("decisionsOnly", "false");
        }
        if (cursor) params.set("cursor", cursor);
        const v = await client.request<{
          items: AttentionView[];
          hasMore: boolean;
          cursor: string;
        }>(`/companies/${w.company}/attention?${params}`);
        if (!active || generation !== client.generation) return;
        items.push(...v.items);
        if (!v.hasMore) break;
        if (!v.cursor || seen.has(v.cursor))
          throw Error("Invalid attention cursor.");
        cursor = v.cursor;
        seen.add(cursor);
      } while (true);
      if (active) setLoaded({ scope, items });
    })().catch((e) => {
      if (active) {
        setError(e.message);
        setLoaded(null);
        if (e instanceof NativeApiError && [401, 403, 404].includes(e.status))
          purgeGone();
      }
    });
    return () => {
      active = false;
    };
  }, [
    scope,
    showActions,
    w.foreground,
    w.company,
    state,
    decisions,
    sourceTaskId,
  ]);
  const items = loaded?.scope === scope && w.foreground ? loaded.items : null;
  useEffect(() => {
    let active = true;
    if (items && selected && !items.some((i) => i.id === selected.id)) {
      void Promise.resolve().then(() => {
        if (active) purgeGone();
      });
    }
    return () => {
      active = false;
    };
  }, [items, selected]);
  const item = items?.find((i) => i.id === selected?.id);
  function open(i: AttentionView) {
    const route = attentionRoute(w.company, i.sourceKind, i.sourceId, i.link);
    if (!route) return;
    if (route.pathname === "/chat/[id]") w.select(route.params.id);
    router.push(route);
  }
  return (
    <Box style={copyStyle.stack}>
      {sourceTaskId ? (
        <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
          Task blockers
        </Text>
      ) : (
        <>
          <ScreenHeading title="Inbox" />
          <MyInvitations />
          <Box style={inboxStyles.views}>
            {inboxViews.map(({ value, label }) => (
              <Action
                key={value}
                title={label}
                selected={tab === value}
                style={inboxStyles.viewButton}
                onPress={() => {
                  if (onViewChange) onViewChange(value);
                  else setLocalView(value);
                  setSelected(null);
                }}
              />
            ))}
          </Box>
          {tab === "notifications" && <WorkspaceUpdates />}
          {tab === "chat" && <ChatUpdates />}
        </>
      )}
      {showActions && (
        <Box style={copyStyle.stack}>
          {!sourceTaskId && (
            <Box style={ui.row}>
              <FilterBar
                label="Status"
                value={state}
                options={[
                  { value: "open", label: "Open" },
                  { value: "resolved", label: "Resolved" },
                  { value: "all", label: "All items" },
                ]}
                onChange={(v) => {
                  setState(v);
                  setSelected(null);
                }}
              />
              <Action
                title="Decisions only"
                selected={decisions}
                onPress={() => {
                  setSelected(null);
                  setDecisions(!decisions);
                }}
              />
            </Box>
          )}
          {!items && (
            <StatusNotice
              tone={error ? "error" : undefined}
              action={
                error ? (
                  <Action
                    title="Try again"
                    onPress={() => setEpoch((e) => e + 1)}
                  />
                ) : undefined
              }
            >
              {error || "Loading action items…"}
            </StatusNotice>
          )}
          {items?.map((i) => (
            <Surface key={i.id}>
              <StatusBadge
                label={i.snoozedUntil ? "Snoozed" : attentionStates[i.state]}
                tone={i.canDecide ? "accent" : "neutral"}
              />
              <Text style={mobileUI.recordTitle}>{i.title}</Text>
              {!!i.summary && <Text style={copyStyle.text}>{i.summary}</Text>}
              {!!i.ownerName && (
                <Text style={inboxStyles.timestamp}>Owner: {i.ownerName}</Text>
              )}
              {!!i.snoozedUntil && (
                <Text style={inboxStyles.timestamp}>
                  Until{" "}
                  {formatWorkDate(i.snoozedUntil, w.work?.company.timezone)}
                </Text>
              )}
              <Action
                title={i.canDecide ? "Open business decision" : "Open source"}
                primary={i.canDecide}
                onPress={() => open(i)}
              />
              {i.actions.length > 0 && (
                <Box style={ui.row}>
                  {(i.actions as AttentionTransitionInput["action"][]).map(
                    (a) => (
                      <Action
                        key={a}
                        title={transitionLabels[a]}
                        accessibilityLabel={`${transitionLabels[a]} Inbox item`}
                        onPress={() =>
                          setSelected({
                            id: i.id,
                            action: a,
                          })
                        }
                      />
                    ),
                  )}
                </Box>
              )}
            </Surface>
          ))}
          {items?.length === 0 && (
            <EmptyState
              title={
                sourceTaskId ? "No open blockers" : "No matching action items"
              }
              description={
                sourceTaskId
                  ? "This task has no blockers in the Inbox."
                  : "Try another status or turn off Decisions only."
              }
            />
          )}
          {item && selected && (
            <AttentionAction
              key={
                w.company +
                ":" +
                w.session?.user.id +
                ":" +
                item.id +
                ":" +
                selected.action
              }
              id={item.id}
              action={selected.action}
              authorization={scope + ":" + item.sourceVersion}
              onClose={() => setSelected(null)}
              onDone={() => {
                setSelected(null);
                setEpoch((e) => e + 1);
                void w.refresh("attention");
              }}
            />
          )}
        </Box>
      )}
    </Box>
  );
}

function WorkspaceUpdates() {
  const w = useWorkspace();
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [paging, setPaging] = useState<{ scope: string; snapshot: string; trail: string[] }>();
  const [reading, setReading] = useState<string | null>(null);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  type Update = NonNullable<WorkData["notifications"]>[number];
  const supportsHistory = typeof w.work?.notificationUnread === "number";
  const scope = JSON.stringify([client.endpoint, w.company, w.session?.user.id, w.work?.readBasis, filter]);
  const position = paging?.scope === scope ? paging : undefined;
  const trail = position?.trail ?? [];
  const history = useExecutionRead<NotificationPage<Update>>(
    notificationHistoryPath(filter, position && {
      snapshot: position.snapshot,
      cursor: trail.at(-1) ?? "",
    }),
    supportsHistory, undefined, {
      paginate: false,
      refreshOnWorkspaceUpdate: false,
      readVersion: `${w.work?.notificationTotal ?? ""}:${w.work?.notificationUnread ?? ""}`,
    },
  );
  const source = w.foreground ? w.work : null;
  const unread = unreadNotificationCount(source);
  const shown = supportsHistory
    ? history.data?.items ?? []
    : (source?.notifications ?? [])
        .filter((row) => filter !== "unread" || !row.read)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const snapshot = history.data?.snapshot;
  const nextCursor = history.data?.nextCursor;

  async function open(row?: Update) {
    if (pending.current || !w.foreground) return;
    if (!row && supportsHistory && !snapshot) return;
    pending.current = true;
    setReading(row?.id ?? "all");
    setError("");
    const generation = client.generation;
    const current = () => active.current && generation === client.generation;
    try {
      if (!row || !row.read) {
        await client.request(
          `/companies/${w.company}/notifications/read`,
          "POST",
          {
            ids: row ? [row.id] : [],
            ...(!row && snapshot ? { through: snapshot } : {}),
          },
        );
        if (!current()) return;
        if (!row) setPaging(undefined);
        if (supportsHistory) history.retry();
        await w.refresh("attention");
      }
      if (!current()) return;
      if (row?.expenseId)
        router.push({
          pathname: "/expense/[id]",
          params: { id: row.expenseId, company: w.company },
        });
      else if (row?.taskId)
        router.push({
          pathname: "/task/[id]",
          params: { id: row.taskId, company: w.company },
        });
    } catch (e) {
      if (current())
        setError(
          e instanceof Error ? e.message : "Unable to update notifications.",
        );
    } finally {
      pending.current = false;
      if (active.current) setReading(null);
    }
  }
  return (
    <Box style={inboxStyles.section}>
      <Box style={inboxStyles.toolbar}>
        <Action
          title="All"
          selected={filter === "all"}
          onPress={() => { setFilter("all"); setPaging(undefined); }}
        />
        <Action
          title={`Unread (${unread})`}
          selected={filter === "unread"}
          onPress={() => { setFilter("unread"); setPaging(undefined); }}
        />
        {(unread > 0 || reading === "all") && (
          <Action
            title={reading === "all" ? "Marking as read…" : "Mark all read"}
            accessibilityLabel="Mark all workspace updates read"
            quiet
            busy={reading === "all"}
            disabled={reading !== null || (supportsHistory && !snapshot)}
            onPress={() => void open()}
          />
        )}
      </Box>
      {unread > 0 && (
        <Text style={mobileUI.secondary}>
          {supportsHistory
            ? "Mark all read covers workspace updates received when this list opened. Chat and actions have their own read state."
            : "Mark all read applies to this company’s workspace updates. Chat unread counts and pending actions stay separate."}
        </Text>
      )}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      {history.loading && <Text accessibilityRole="progressbar">Loading updates…</Text>}
      {!!history.error && (
        <StatusNotice tone="error" action={!history.denied && (
          <Action title="Retry updates" onPress={() => { setPaging(undefined); history.retry(); }} />
        )}>
          {history.error}
        </StatusNotice>
      )}
      {shown.length ? (
        <Box style={inboxStyles.feed}>
          {shown.map((row, index) => {
            const destination = row.expenseId
              ? "expense"
              : row.taskId
                ? "task"
                : "";
            return (
              <InboxUpdateRow
                key={row.id}
                title={row.title}
                body={row.body}
                time={updateTime(row.createdAt)}
                read={row.read}
                last={index === shown.length - 1}
                disabled={reading !== null}
                busy={reading === row.id}
                onPress={
                  destination || !row.read ? () => void open(row) : undefined
                }
                hint={
                  destination
                    ? `Opens the ${destination}`
                    : "Marks this notification as read"
                }
              />
            );
          })}
        </Box>
      ) : (!supportsHistory || history.ready) && (
        <EmptyState
          title={
            filter === "unread" ? "You're caught up" : "No notifications yet"
          }
          description={
            filter === "unread"
              ? "You have no unread notifications."
              : "Workspace notifications will appear here."
          }
        />
      )}
      {snapshot && (trail.length > 0 || nextCursor) && (
        <Box style={inboxStyles.toolbar}>
          {trail.length > 0 && (
            <Action title="Newer updates" disabled={reading !== null} onPress={() =>
              setPaging({ scope, snapshot, trail: trail.slice(0, -1) })} />
          )}
          {!!nextCursor && (
            <Action title="Older updates" disabled={reading !== null} onPress={() =>
              setPaging({ scope, snapshot, trail: [...trail, nextCursor] })} />
          )}
        </Box>
      )}
    </Box>
  );
}

function ChatUpdates() {
  const w = useWorkspace();
  const [opening, setOpening] = useState("");
  const [error, setError] = useState("");
  const pending = useRef(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const events = w.foreground ? (w.inbox ?? []) : [];

  async function open(event: (typeof events)[number]) {
    if (pending.current || !w.foreground) return;
    pending.current = true;
    setOpening(event.eventId);
    setError("");
    const generation = client.generation;
    const current = () => active.current && generation === client.generation;
    try {
      if (!event.read) {
        await client.request(
          `/companies/${w.company}/communication/inbox/${event.eventId}/ack`,
          "POST",
          {},
        );
      }
      if (!current()) return;
      w.select(event.conversationId);
      router.push({
        pathname: "/chat/[id]",
        params: { id: event.conversationId, company: w.company, messageId: event.messageId },
      });
    } catch (e) {
      if (current())
        setError(
          e instanceof Error ? e.message : "Unable to open the conversation.",
        );
    } finally {
      pending.current = false;
      if (active.current) setOpening("");
    }
  }

  if (!events.length) {
    return (
      <EmptyState
        title="No chat updates yet"
        description="New messages and conversation changes will appear here."
      />
    );
  }
  return (
    <Box style={inboxStyles.section}>
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      <Box style={inboxStyles.feed}>
        {events.map((event, index) => {
          const conversation = w.conversations.find(
            (entry) => entry.id === event.conversationId,
          );
          return (
            <InboxUpdateRow
              key={event.eventId}
              title={
                conversation
                  ? conversationName(conversation, w.work?.people ?? [])
                  : "Conversation"
              }
              body={updateLabel(event.kind)}
              time={updateTime(event.createdAt)}
              read={event.read}
              last={index === events.length - 1}
              disabled={!!opening}
              busy={opening === event.eventId}
              onPress={() => void open(event)}
              hint="Opens the conversation"
            />
          );
        })}
      </Box>
    </Box>
  );
}

function InboxUpdateRow({
  title,
  body,
  time,
  read,
  last,
  disabled,
  busy,
  onPress,
  hint,
}: {
  title: string;
  body: string;
  time: string;
  read: boolean;
  last: boolean;
  disabled: boolean;
  busy: boolean;
  onPress?: () => void;
  hint: string;
}) {
  const label = [title, body, time, !read && "Unread"]
    .filter(Boolean)
    .join(". ");
  const rowStyle = [
    inboxStyles.update,
    read && inboxStyles.readUpdate,
    !last && inboxStyles.divider,
  ];
  const content = (
    <>
      <Box style={inboxStyles.marker} importantForAccessibility="no">
        {!read && <Box style={inboxStyles.unreadDot} />}
      </Box>
      <Box style={inboxStyles.updateText}>
        <Text style={[mobileUI.recordTitle, !read && inboxStyles.unreadTitle]}>
          {title}
        </Text>
        {!!body && <Text style={copyStyle.text}>{body}</Text>}
        {!!time && <Text style={inboxStyles.timestamp}>{time}</Text>}
      </Box>
      {!!onPress && (
        <Text
          accessible={false}
          importantForAccessibility="no"
          style={inboxStyles.chevron}
        >
          ›
        </Text>
      )}
    </>
  );
  if (!onPress)
    return (
      <Box accessible accessibilityLabel={label} style={rowStyle}>
        {content}
      </Box>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [...rowStyle, pressed && inboxStyles.pressed]}
    >
      {content}
    </Pressable>
  );
}

function AttentionAction({
  id,
  action,
  authorization,
  onClose,
  onDone,
}: {
  id: string;
  action: AttentionTransitionInput["action"];
  authorization: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const w = useWorkspace();
  const [draft, setDraft, retire] = useRamInput(
    "$attention:" + id,
    action,
    empty,
  );
  const [loaded, setLoaded] = useState<{
    authorization: string;
    item: AttentionView;
  } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const denied = useEffectEvent(() => {
    retire();
    onClose();
  });
  useEffect(() => {
    let active = true;
    const generation = client.generation;
    void Promise.resolve().then(() => {
      if (active) setError("");
    });
    client
      .request<{ item: AttentionView }>(
        `/companies/${w.company}/attention/${id}`,
      )
      .then((v) => {
        if (active && generation === client.generation)
          setLoaded({ authorization, item: v.item });
      })
      .catch((e) => {
        if (active) {
          setError(e.message);
          setLoaded(null);
          if (
            e instanceof NativeApiError &&
            [401, 403, 404].includes(e.status)
          ) {
            denied();
          }
        }
      });
    return () => {
      active = false;
    };
  }, [authorization, id, w.company]);
  const item = loaded?.authorization === authorization ? loaded.item : null;
  const unreview = useEffectEvent(() =>
    setDraft((d) => ({ ...d, reviewed: false })),
  );
  useEffect(() => {
    if (
      item &&
      draft.reviewed &&
      !draft.attempt &&
      draft.reviewVersion !== item.version
    )
      void Promise.resolve().then(() => unreview());
  }, [item, draft.reviewed, draft.attempt, draft.reviewVersion]);
  const locked = busy || !!draft.attempt || draft.reviewed;
  function change(v: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...v, reviewed: false }));
  }
  const zone = w.work?.company.timezone ?? "Asia/Kolkata";
  let instant = draft.instant;
  let dateError = "";
  let choices: string[] = [];
  if (action === "snooze") {
    try {
      const selected = draft.instant ? new Date(draft.instant) : null;
      const minute = selected && Number.isFinite(selected.getTime()) ? new Date(Math.floor(selected.getTime() / 60_000) * 60_000).toISOString() : "";
      const validated = workDeadline(
        draft.date,
        draft.time,
        w.work?.company.timezone ?? "Asia/Kolkata",
        minute,
      ).dueAt;
      // The one-hour shortcut keeps seconds even though the picker edits minutes.
      instant = minute && validated === minute ? draft.instant : validated;
      if (!draft.time || !instant)
        dateError = "Choose a company-local date and time.";
    } catch (e) {
      dateError = (e as Error).message;
      if (e instanceof DeadlineChoiceError) choices = e.candidates;
    }
  }
  async function submit() {
    if (guard.current || !item) return;
    guard.current = true;
    setBusy(true);
    const snapshot = draft;
    const generation = client.generation;
    const payload =
      draft.attempt ??
      attentionIntent(
        item,
        action,
        {
          reason: draft.reason,
          recipientId: draft.recipientId,
          snoozedUntil: instant,
        },
        Crypto.randomUUID(),
      );
    setDraft({ ...draft, attempt: payload });
    try {
      await client.request(
        `/companies/${w.company}/attention/${id}/transition`,
        "POST",
        payload,
      );
      if (alive.current && generation === client.generation) {
        retire({ ...snapshot, attempt: payload });
        onDone();
      }
    } catch (e) {
      if (alive.current && generation === client.generation) {
        setError((e as Error).message);
        if (e instanceof NativeApiError && [401, 403, 404].includes(e.status)) {
          retire();
          onClose();
        }
      }
    } finally {
      guard.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const name =
    action === "route"
      ? "routing"
      : action === "resolve"
        ? "resolution"
        : action === "snooze"
          ? "snooze"
          : "unsnooze";
  return (
    <Sheet title={"Review Inbox " + name} onClose={onClose} busy={busy}>
      {!item ? (
        <Text
          style={error ? ui.error : copyStyle.text}
          accessibilityLiveRegion={error ? "assertive" : "polite"}
          accessibilityRole={error ? "alert" : undefined}
        >
          {error || "Checking current source access…"}
        </Text>
      ) : (
        <>
          <Text style={copyStyle.text}>{item.title}</Text>
          <Text style={copyStyle.text}>
            Inbox state only. Business approval uses the source workflow.
          </Text>
          {(action === "route" || action === "resolve") && (
            <Box style={inboxStyles.field}>
              <Text style={mobileUI.filterLabel}>
                {action === "route" ? "Routing reason" : "Resolution reason"}
              </Text>
              <TextInput
                placeholderTextColor={colors.secondary}
                accessibilityLabel={
                  action === "route" ? "Routing reason" : "Resolution reason"
                }
                style={[styles.input, inboxStyles.input]}
                value={draft.reason}
                editable={!locked}
                onChangeText={(reason) => change({ reason })}
              />
            </Box>
          )}
          {action === "route" && (
            <PersonPicker
              label="Route to"
              people={item.routePeople}
              value={draft.recipientId}
              onChange={(recipientId) => change({ recipientId })}
              disabled={locked}
            />
          )}
          {action === "snooze" && (
            <>
              <Action title="In one hour" disabled={locked} onPress={() => {
              const at = new Date(Date.now() + 3_600_000);
              const instant = at.toISOString();
              change({ date: companyDate(at, zone), time: deadlineLocalTime(instant, zone), instant });
            }} />
            <DeadlinePicker
                date={draft.date}
                time={draft.time}
                timezone={w.work?.company.timezone ?? "Asia/Kolkata"}
                disabled={locked}
                onChange={(v) => change({ ...v, instant: "" })}
              />
              {!!dateError && (
                <Text style={ui.error} accessibilityRole="alert">
                  {dateError}
                </Text>
              )}
              {choices.map((choice) => (
                <Action
                  key={choice}
                  title={describeScheduleTime(choice, zone)}
                  disabled={locked}
                  onPress={() => change({ instant: choice })}
                />
              ))}
            </>
          )}
          {!draft.reviewed && !draft.attempt && (
            <Action
              title={"Review " + name}
              primary
              disabled={
                busy ||
                ((action === "route" || action === "resolve") &&
                  !draft.reason.trim()) ||
                (action === "route" && !draft.recipientId) ||
                (action === "snooze" && !!dateError)
              }
              onPress={() =>
                setDraft((d) => ({
                  ...d,
                  reviewed: true,
                  reviewVersion: item.version,
                }))
              }
            />
          )}
          {(draft.reviewed || draft.attempt) && (
            <>
              <Text style={copyStyle.text}>
                {draft.reason}
                {action === "route"
                  ? " · " +
                    item.routePeople.find((p) => p.id === draft.recipientId)
                      ?.name
                  : ""}
                {action === "snooze" ? " · " + describeScheduleTime(instant, zone) : ""}
              </Text>
              <Action
                title={draft.attempt ? "Retry same action" : "Confirm " + name}
                primary
                busy={busy}
                onPress={() => void submit()}
              />
              <Action
                title="Edit action"
                disabled={busy}
                onPress={() =>
                  setDraft((d) => ({ ...d, attempt: null, reviewed: false }))
                }
              />
            </>
          )}
          {!!error && (
            <Text
              style={ui.error}
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
            >
              {error}
            </Text>
          )}
        </>
      )}
    </Sheet>
  );
}

const inboxStyles = StyleSheet.create({
  views: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  viewButton: { flexGrow: 1, flexBasis: 96, maxWidth: "100%" },
  section: { gap: space.sm },
  toolbar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.sm,
  },
  feed: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: metrics.panelRadius,
    overflow: "hidden",
  },
  update: {
    backgroundColor: colors.surface,
    flexDirection: "row",
    alignItems: "flex-start",
    minHeight: metrics.touch,
    padding: space.lg,
    gap: space.md,
  },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.border },
  readUpdate: { backgroundColor: colors.surfaceMuted },
  marker: { width: 8, paddingTop: space.sm },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.accent,
  },
  unreadTitle: { fontWeight: "700" },
  updateText: { flex: 1, minWidth: 0, gap: space.xs },
  timestamp: {
    fontSize: typeScale.meta,
    lineHeight: leading.meta,
    color: colors.secondary,
  },
  chevron: {
    color: colors.secondary,
    fontSize: typeScale.title,
    lineHeight: leading.title,
  },
  pressed: { backgroundColor: colors.accentSoft },
  field: { gap: space.xs },
  input: { marginVertical: 0 },
});

const UPDATE_LABELS: Record<string, string> = {
  message_mention: "Mentioned you in chat",
  message_created: "New message",
  message_edited: "Message edited",
  message_removed: "Message removed",
  record_created: "New request",
  record_revised: "Request updated",
  record_response: "New response",
  membership_changed: "Members changed",
  policy_changed: "Settings changed",
  content_expired: "Content expired",
};
function updateLabel(kind?: string) {
  if (!kind) return "Update";
  return UPDATE_LABELS[kind] ?? kind.replaceAll("_", " ");
}
function updateTime(at?: string) {
  const d = at ? new Date(at) : null;
  if (!d || isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
