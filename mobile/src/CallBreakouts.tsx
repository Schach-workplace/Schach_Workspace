// T042 on mobile: the call follows its person between a meeting's main room
// and its breakout rooms, and a host runs the rooms from the call. The server
// decides and enforces where everyone is; useCallBreakouts reads that place
// (on a realtime frame, and by polling) and reconnects when it changed, with
// the microphone and camera as they were.
import { useCallback, useEffect, useRef, useState } from "react";
import * as Crypto from "expo-crypto";
import { useLocalParticipant } from "@livekit/react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { StatusNotice } from "./MobileUI";
import { client, NativeApiError } from "./client";
import { copy as copyStyle } from "./copy";
import { acquireRealtime } from "./realtime";
import { joinNativePlace } from "./callPlace";
import type { CallConnection } from "./Workspace";
import {
  BREAKOUT_COUNTDOWNS,
  BREAKOUT_POLL_MS,
  MAX_BREAKOUT_ANNOUNCEMENT,
  MAX_BREAKOUT_ROOMS,
  breakoutErrorText,
  breakoutNoticeText,
  breakoutPaths,
  countdownText,
  isBreakoutNotice,
  parseBreakouts,
  placeChanged,
  planRequest,
  secondsLeft,
  splitIntoRooms,
  type BreakoutPerson,
  type BreakoutView,
} from "../../shared/communication/breakouts";
import { createRejoinBudget, disconnectMayRejoin, parseCallMeeting } from "../../shared/communication/callPermissions";

export interface CallMedia {
  audio: boolean;
  video: boolean;
}

function failure(e: unknown, fallback: string) {
  if (e instanceof NativeApiError) return breakoutErrorText(e.code, e.message || fallback);
  return (e as Error)?.message || fallback;
}
const over = (e: unknown) => e instanceof NativeApiError && (e.status === 404 || e.status === 410);

/** Remembers the person's own microphone and camera state across a move. */
export function LocalCallMedia({ onChange }: { onChange: (media: CallMedia) => void }) {
  const { isMicrophoneEnabled: audio, isCameraEnabled: video } = useLocalParticipant();
  useEffect(() => {
    onChange({ audio, video });
  }, [audio, video, onChange]);
  return null;
}

/** Follows the person's place for the current call; idle outside meetings. */
export function useCallBreakouts({
  company,
  device,
  connection,
  onMove,
  onOver,
  onRefused,
}: {
  company: string;
  device: string;
  connection: CallConnection | null;
  onMove: (next: CallConnection) => void;
  onOver: () => void;
  /** The server refused to let the person join again: onOver was called. */
  onRefused?: (error: unknown) => void;
}) {
  const callId = connection?.place ? connection.call.id : "";
  const budget = useRef(createRejoinBudget()).current;
  const [view, setView] = useState<BreakoutView | null>(null);
  const [moving, setMoving] = useState(false);
  const [told, setTold] = useState("");
  const [error, setError] = useState("");
  const latest = useRef({ connection, onMove, onOver, onRefused, device });
  latest.current = { connection, onMove, onOver, onRefused, device };
  const busy = useRef(false);
  const media = useRef<CallMedia | undefined>(undefined);
  const startWith = useRef<CallMedia | undefined>(undefined);
  const remember = useCallback((next: CallMedia) => {
    media.current = next;
  }, []);
  const current = useCallback((id: string) => latest.current.connection?.call.id === id, []);

  /** Connects to where the person is. last: there is no working connection to keep when it fails. */
  const follow = useCallback(async (last = false) => {
    const id = latest.current.connection?.call.id;
    if (busy.current || !id) return;
    busy.current = true;
    setMoving(true);
    setError("");
    try {
      const next = await joinNativePlace(company, latest.current.device, id, () => current(id), { lifecycleReports: true });
      if (!current(id)) return;
      startWith.current = media.current;
      latest.current.onMove(next);
    } catch (e) {
      if (!current(id)) return;
      if (last || over(e)) {
        latest.current.onOver();
        if (last) latest.current.onRefused?.(e);
      }
      else setError(failure(e, "You could not be moved. Trying again."));
    } finally {
      busy.current = false;
      setMoving(false);
    }
  }, [company, current]);

  const show = useCallback(
    (next: BreakoutView) => {
      setView(next);
      const moved = placeChanged(latest.current.connection?.place ?? undefined, next.me);
      if (moved) void follow();
      return moved;
    },
    [follow],
  );
  const check = useCallback(async () => {
    const next = parseBreakouts(await client.requestCall<unknown>(`/companies/${company}${breakoutPaths.forCall(callId)}`));
    return !!next && current(callId) && show(next);
  }, [company, callId, current, show]);

  useEffect(() => {
    setView(null);
    setTold("");
    setError("");
    if (!callId) {
      media.current = startWith.current = undefined;
      return;
    }
    const read = () => void check().catch(() => undefined); // The next poll retries.
    read();
    const timer = setInterval(read, BREAKOUT_POLL_MS);
    const lease = acquireRealtime(company);
    const stop = lease?.connection.onModeration((m) => {
      if (m.callId !== callId || !isBreakoutNotice(m.action)) return;
      setTold(breakoutNoticeText(m.action));
      read();
    });
    return () => {
      clearInterval(timer);
      stop?.();
      lease?.release();
    };
  }, [company, callId, check]);

  /**
   * T039: a refused token (a host changed what the person may publish) gets a
   * fresh one, for wherever they are now. Any other end may be a move.
   */
  const disconnected = async (token: string, reason?: number) => {
    if (latest.current.connection?.token !== token || busy.current) return;
    if (parseCallMeeting(latest.current.connection.meeting) && disconnectMayRejoin(reason) && budget.take()) return follow(true);
    if (callId) {
      try {
        if (await check()) return;
      } catch {
        // Unknown: end the call screen, as outside meetings.
      }
      if (latest.current.connection?.token !== token) return;
    }
    latest.current.onOver();
  };
  return { view, moving, joining: () => busy.current, told, error, show, disconnected, remember: callId ? remember : undefined, startWith: startWith.current };
}

function useSecondsLeft(view: BreakoutView | null) {
  const read = useRef({ view, at: Date.now() });
  if (read.current.view !== view) read.current = { view, at: Date.now() };
  const [, tick] = useState(0);
  const counting = !!view?.closesAt;
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [counting]);
  return view ? secondsLeft(view, Date.now() - read.current.at) : null;
}

/** What a participant sees during the call: their room, countdown, notices. */
export function BreakoutStatus({
  company,
  state,
  textStyle,
}: {
  company: string;
  state: Pick<ReturnType<typeof useCallBreakouts>, "view" | "moving" | "told" | "error" | "show">;
  textStyle?: object;
}) {
  const { view, moving, told, error, show } = state;
  const left = useSecondsLeft(view);
  const [managing, setManaging] = useState(false);
  const [problem, setProblem] = useState("");
  if (!view) return null;
  async function goBack(from: BreakoutView) {
    setProblem("");
    try {
      const next = parseBreakouts(
        await client.request<unknown>(`/companies/${company}${breakoutPaths.base(from.meetingId, from.occurrenceId)}/return`, "POST", { generation: from.me.generation }),
      );
      if (next) show(next);
    } catch (e) {
      setProblem(failure(e, "You could not go back. Retry."));
    }
  }
  const note = view.announcements[0];
  const text = textStyle ?? copyStyle.text;
  return (
    <Box accessibilityLabel="Breakout rooms" style={copyStyle.stack}>
      {!!(error || problem) && (
        <Text accessibilityRole="alert" style={text}>
          {error || problem}
        </Text>
      )}
      {view.state === "open" && (
        <>
          <Text accessibilityLiveRegion="polite" style={text}>
            {moving ? "Moving you…" : view.me.place === "room" ? `Breakout room: ${view.me.roomName}` : "Main room"}
            {left === null ? "" : ` · ${countdownText(left)}`}
          </Text>
          {!!note && (
            <Text accessibilityLiveRegion="polite" style={text}>
              {`${note.authorName}: ${note.text}`}
            </Text>
          )}
          {view.me.canReturn && <Action title="Return to the main room" disabled={moving} onPress={() => void goBack(view)} />}
        </>
      )}
      {view.state !== "open" && !!told && (
        <Text accessibilityLiveRegion="polite" style={text}>
          {told}
        </Text>
      )}
      {view.canManage && <Action title="Breakout rooms" onPress={() => setManaging(true)} />}
      {managing && view.canManage && <BreakoutSheet company={company} view={view} onView={show} onClose={() => setManaging(false)} />}
    </Box>
  );
}

/** Plan, open, move, announce and close, for a host or co-host. */
export function BreakoutSheet({
  company,
  view,
  onView,
  onClose,
}: {
  company: string;
  view: BreakoutView;
  onView: (view: BreakoutView) => unknown;
  onClose: () => void;
}) {
  type Draft = ReturnType<typeof splitIntoRooms>;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [count, setCount] = useState(2);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [text, setText] = useState("");
  const textKey = useRef(Crypto.randomUUID());
  const left = useSecondsLeft(view);
  const base = `/companies/${company}${breakoutPaths.base(view.meetingId, view.occurrenceId)}`;
  const open = view.state === "open";
  const rooms: Draft =
    draft ?? view.rooms.map((r) => ({ id: r.id, name: r.name, people: view.people.filter((p) => p.roomId === r.id).map((p) => ({ kind: p.kind, id: p.id })) }));

  async function post(action: string, body: unknown) {
    const raw = await client.request<unknown>(base + (action ? `/${action}` : ""), "POST", body);
    const next = parseBreakouts(raw);
    if (next) onView(next);
    return { next: next ?? view, stayed: (raw as { stayed?: { id: string }[] }).stayed ?? [] };
  }
  async function run(work: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError(failure(e, "The change could not be saved. Retry."));
      const fresh = parseBreakouts(await client.request<unknown>(base).catch(() => null));
      if (fresh) onView(fresh);
    } finally {
      setBusy(false);
    }
  }
  const openRooms = () =>
    run(async () => {
      let saved = view;
      if (draft) {
        saved = (await post("", planRequest(view, draft))).next;
        setDraft(null);
      }
      const { stayed } = await post("open", { expectedVersion: saved.version });
      const names = stayed.map((s) => view.people.find((p) => p.id === s.id)?.name).filter(Boolean);
      if (names.length) setNotice(`Still in the main room: ${names.join(", ")}. Their app cannot join breakout rooms, or they left the meeting.`);
    });
  function put(person: BreakoutPerson, index: number) {
    setChosen("");
    if (open) {
      void run(() => post("move", { kind: person.kind, id: person.id, roomId: index < 0 ? "" : view.rooms[index].id, generation: person.generation }));
      return;
    }
    setDraft(
      rooms.map((room, i) => {
        const others = room.people.filter((p) => p.id !== person.id);
        return { ...room, people: i === index ? [...others, { kind: person.kind, id: person.id }] : others };
      }),
    );
  }
  const roomOf = (p: BreakoutPerson) => (open ? view.rooms.findIndex((r) => p.inRoom && r.id === p.roomId) : rooms.findIndex((r) => r.people.some((x) => x.id === p.id)));
  return (
    <Sheet title="Breakout rooms" onClose={onClose} busy={busy}>
      <Box style={copyStyle.stack}>
        {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
        {!!notice && <StatusNotice tone="success">{notice}</StatusNotice>}
        {left !== null && <Text style={copyStyle.text}>{countdownText(left)}</Text>}
        {!open && (
          <>
            <Text style={copyStyle.text}>{count === 1 ? "1 room" : `${count} rooms`}</Text>
            <Box style={ui.row}>
              <Action title="Fewer rooms" disabled={busy || count <= 1} onPress={() => setCount(count - 1)} />
              <Action title="More rooms" disabled={busy || count >= MAX_BREAKOUT_ROOMS} onPress={() => setCount(count + 1)} />
              <Action title="Split people evenly" disabled={busy} onPress={() => setDraft(splitIntoRooms(view.people, count, view.rooms))} />
            </Box>
          </>
        )}
        {rooms.length > 0 &&
          view.people.map((p) => {
            const at = roomOf(p);
            const where = at < 0 ? "Main room" : rooms[at]?.name;
            return (
              <Box key={p.kind + p.id} style={copyStyle.stack}>
                <Action
                  title={`${p.name}${p.kind === "guest" ? " (guest)" : ""} · ${where}`}
                  disabled={busy || !p.supported}
                  selected={chosen === p.id}
                  onPress={() => setChosen(chosen === p.id ? "" : p.id)}
                />
                {!p.supported && <Text style={copyStyle.text}>Their app stays in the main room.</Text>}
                {chosen === p.id && (
                  <Box style={ui.row}>
                    {[{ name: "Main room" }, ...rooms].map((r, i) => i - 1 !== at && <Action key={i} title={`Put in ${r.name}`} disabled={busy} onPress={() => put(p, i - 1)} />)}
                  </Box>
                )}
              </Box>
            );
          })}
        {!open && rooms.length > 0 && <Action primary title="Open rooms" disabled={busy || !view.callId} onPress={() => void openRooms()} />}
        {open && (
          <>
            <TextInput
              accessibilityLabel="Announcement to every room"
              placeholder="Announcement to every room"
              value={text}
              maxLength={MAX_BREAKOUT_ANNOUNCEMENT}
              multiline
              style={ui.input}
              onChangeText={(next: string) => {
                setText(next);
                textKey.current = Crypto.randomUUID();
              }}
            />
            <Action
              title="Send to all rooms"
              disabled={busy || !text.trim()}
              onPress={() =>
                void run(async () => {
                  await post("announce", { generation: view.generation, retryKey: textKey.current, text: text.trim() });
                  setText("");
                  textKey.current = Crypto.randomUUID();
                  setNotice("Announcement sent to every room.");
                })
              }
            />
            <Box style={ui.row}>
              {BREAKOUT_COUNTDOWNS.map((seconds) => (
                <Action
                  key={seconds}
                  title={seconds ? `Close in ${seconds / 60} min` : "Close rooms now"}
                  disabled={busy}
                  onPress={() => void run(() => post("close", { generation: view.generation, ...(seconds ? { afterSeconds: seconds } : {}) }))}
                />
              ))}
              {!!view.closesAt && <Action title="Keep rooms open" disabled={busy} onPress={() => void run(() => post("close", { generation: view.generation, cancel: true }))} />}
            </Box>
          </>
        )}
      </Box>
    </Sheet>
  );
}
