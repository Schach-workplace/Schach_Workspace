// M11-T31.1, from src/KnowledgeTabs.tsx: one open whiteboard or note. Own changes show at once and go to the server
// a moment later; the changes of others come while the board is open and the app is in front. The version check of
// BoardReplica decides: the text of somebody else is never written over without a question.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  BOARD_ELEMENT_LABELS,
  BOARD_LIMITS,
  DraftField,
  boardPath,
  boardReplicas,
  canDeleteBoard,
  type BoardElement,
  type BoardElementData,
  type BoardElementKind,
  type BoardReplica,
  type DraftCommit,
} from "../../../../../shared/communication/boards";
import { notAvailableText } from "../../shell/accessRule";
import { refusal, type KnowledgeRoom } from "./boardTransport";

export function useLive() {
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  return live;
}

/** false: the change was not possible, and the error says why. */
export type Change = (fn: () => void) => boolean;
type Commit = (next: string, focus: DraftCommit["focus"]) => boolean;

/**
 * A local draft committed on blur, after a pause in typing and on unmount (shared DraftField): only a draft that
 * differs from what the field showed when editing began is committed, with the element version from then, so
 * focusing and leaving a field never writes a stale copy over someone else's change.
 */
export function useDraft(value: string, version: number, commit: Commit, delay = 800) {
  const [field] = useState(() => new DraftField(value, version));
  // of: a text that could not be saved stays until the element changes. Without it: somebody writes here now
  const [typed, setTyped] = useState<{ text: string; of?: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(commit);
  useEffect(() => {
    latest.current = commit;
  }, [commit]);
  useEffect(() => {
    field.sync(value, version);
  }, [field, value, version]);
  const save = useCallback((due: DraftCommit | null) => !due || latest.current(due.value, due.focus), []);
  useEffect(
    () => () => {
      // Unmounting (the item was closed, the page was closed) commits the pending edit instead of dropping it
      clearTimeout(timer.current);
      save(field.end());
    },
    [field, save],
  );
  const end = (due: DraftCommit | null) => setTyped(save(due) || !due ? null : { text: due.value, of: value });
  const focused = useRef(false);
  return {
    value: typed && (typed.of === undefined || typed.of === value) ? typed.text : value,
    onFocus: () => {
      focused.current = true;
      field.begin();
      setTyped({ text: field.draft });
    },
    onBlur: () => {
      focused.current = false;
      clearTimeout(timer.current);
      end(field.end());
    },
    onChangeText: (next: string) => {
      field.edit(next);
      setTyped({ text: next });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        const due = field.pause();
        if (focused.current) save(due);
        else end(due);
      }, delay);
    },
  };
}

export const showText = (data: BoardElementData) => data.text ?? "";

export type BoardSaving = "loading" | "saved" | "saving" | "notSaved" | "offline" | "denied";

export function boardSaving(replica: BoardReplica): BoardSaving {
  if (replica.state === "denied") return "denied";
  if (replica.state === "offline") return replica.hasUnsaved ? "notSaved" : "offline";
  if (replica.state === "saving" || replica.hasUnsaved) return "saving";
  return replica.loaded ? "saved" : "loading";
}

export const SAVING_WORDS: Record<BoardSaving, string> = {
  loading: "Loading",
  saved: "Saved",
  saving: "Saving…",
  notSaved: "Not saved, no internet",
  offline: "No internet",
  denied: "Not available",
};

export type BoardNote = {
  kind: "gone" | "twoVersions" | "deletedItem" | "refused" | "readOnly";
  text: string;
  mine?: string; // the text that was not saved
};

/** What the page has to say now. Every case has its own words, so that no change is lost without one. */
export function boardNote(replica: BoardReplica, localError = ""): BoardNote | null {
  if (replica.state === "denied") return { kind: "gone", text: replica.board ? notAvailableText : replica.error };
  if (localError) return { kind: "refused", text: localError };
  const { conflict } = replica;
  if (conflict) {
    const mine = conflict.patch.text?.trim() || undefined;
    return conflict.deleted
      ? { kind: "deletedItem", text: "Somebody deleted this while you were writing. Your text was not saved.", mine }
      : { kind: "twoVersions", text: "Somebody else changed this while you were writing. Which text should stay?", mine };
  }
  if (replica.error) return { kind: "refused", text: replica.error };
  if (replica.loaded && !replica.permissions.edit)
    return { kind: "readOnly", text: "Only read. You can look at it, but not change it." };
  return null;
}

function foreground() {
  let state: string | null | undefined;
  try {
    state = AppState.currentState;
  } catch {
    state = undefined;
  }
  // No app state source (a test renderer) counts as the foreground.
  return (state ?? "active") === "active";
}

export type BoardTimes = { flushDelay?: number; pollInterval?: number };

export function useBoard(room: KnowledgeRoom, boardId: string, { flushDelay = 300, pollInterval = 2000 }: BoardTimes = {}) {
  const { origin, companyId, userId, conversationId, transport } = room;
  const replica = useMemo(
    () => boardReplicas.get(boardReplicas.key(origin, companyId, userId, conversationId, boardId), conversationId, boardId),
    [origin, companyId, userId, conversationId, boardId],
  );
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [localError, setLocalError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => replica.subscribe(rerender), [replica]);
  useEffect(() => {
    let live = true;
    let polling = false;
    void replica.open(transport).then((ok) => {
      if (live && ok && replica.hasUnsaved) void replica.flush(transport);
    });
    const tick = async () => {
      if (polling || !live || !foreground()) return;
      polling = true;
      try {
        await replica.poll(transport);
        if (live && replica.hasUnsaved) await replica.flush(transport);
      } finally {
        polling = false;
      }
    };
    const timer = setInterval(() => void tick(), pollInterval);
    let subscription: { remove(): void } | undefined;
    try {
      subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") void tick();
      });
    } catch {
      // No app state source: the interval still polls.
    }
    return () => {
      live = false;
      clearInterval(timer);
      subscription?.remove();
      clearTimeout(flushTimer.current);
      // Unsent edits leave with the page: send them now (they stay in the scoped replica if the server
      // cannot be reached).
      if (replica.hasUnsaved) void replica.flush(transport);
    };
  }, [replica, transport, pollInterval]);

  const change: Change = useCallback(
    (fn) => {
      try {
        fn();
      } catch (e) {
        setLocalError((e as Error).message || "That change is not possible.");
        return false;
      }
      setLocalError("");
      clearTimeout(flushTimer.current);
      flushTimer.current = setTimeout(() => void replica.flush(transport), flushDelay);
      return true;
    },
    [replica, transport, flushDelay],
  );

  /** true: the board is deleted for everybody. */
  async function remove(): Promise<boolean> {
    if (deleting) return false;
    setDeleting(true);
    const answer = await transport("DELETE", boardPath(conversationId, boardId));
    setDeleting(false);
    if (answer.status !== 200) {
      setLocalError(refusal(answer, "The board could not be deleted. Check the connection and try again."));
      return false;
    }
    replica.reset();
    return true;
  }

  const denied = replica.state === "denied";
  // The replica still knows a board that was shown before the refusal.
  const board = denied ? null : replica.board;
  return {
    replica,
    board,
    denied,
    editable: replica.loaded && replica.permissions.edit && !denied,
    deletable: !!board && canDeleteBoard(board, replica.permissions, userId),
    localError,
    clearError: () => setLocalError(""),
    change,
    deleting,
    remove,
    retry: () => void replica.open(transport),
  };
}
export type OpenBoard = ReturnType<typeof useBoard>;

// --- Whiteboard items ----------------------------------------------------------------

export const NEW_SIZES: Record<string, { w: number; h: number; color: string }> = {
  sticky: { w: 160, h: 120, color: "yellow" },
  text: { w: 200, h: 48, color: "gray" },
  rect: { w: 160, h: 100, color: "blue" },
  ellipse: { w: 140, h: 100, color: "green" },
};
/** The colours of a board are data that the web shows in the same way, not the look of the app. */
const COLOR_VALUES: Record<string, string> = {
  yellow: "#fef3c7", // check-ui-ok: colour of a board item, the same on the web
  orange: "#ffedd5", // check-ui-ok: the same
  red: "#fee2e2", // check-ui-ok: the same
  pink: "#fce7f3", // check-ui-ok: the same
  purple: "#ede9fe", // check-ui-ok: the same
  blue: "#dbeafe", // check-ui-ok: the same
  green: "#dcfce7", // check-ui-ok: the same
  gray: "#f3f4f6", // check-ui-ok: the same
};
export const fillOf = (color?: string) =>
  (color && COLOR_VALUES[color]) || (color && /^#[0-9a-f]{6}$/i.test(color) ? color + "33" : COLOR_VALUES.gray);
export const clampCoord = (n: number) => Math.round(Math.max(-BOARD_LIMITS.coord, Math.min(BOARD_LIMITS.coord, n)));
export const ADDABLE: BoardElementKind[] = ["sticky", "text", "rect", "ellipse"];
export const NUDGE = 20;
export const capital = (words: string) => words[0].toUpperCase() + words.slice(1);

export function elementLabel(element: BoardElement) {
  const text = showText(element.data).trim();
  return `${BOARD_ELEMENT_LABELS[element.kind]}${text ? `: ${text.slice(0, 60)}` : ""}`;
}

/** A new item lies a little beside the one before it. */
export function newItem(kind: BoardElementKind, count: number): BoardElementData {
  const step = 40 + (count % 12) * 24;
  const size = NEW_SIZES[kind];
  return { x: step, y: step, w: size.w, h: size.h, text: "", color: size.color };
}

// Use one scale for both axes. Fit negative positions and large boards without
// moving the underlying elements or making small shapes into touch targets.
export function boardOverview(elements: BoardElement[]) {
  if (!elements.length) return [];
  const rects = elements.map(({ id, kind, data }) => ({
    id,
    kind,
    x: data.x ?? 0,
    y: data.y ?? 0,
    w: Math.max(1, data.w ?? 160),
    h: Math.max(1, data.h ?? 100),
    color: fillOf(data.color),
  }));
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const width = Math.max(...rects.map((r) => r.x + r.w)) - left;
  const height = Math.max(...rects.map((r) => r.y + r.h)) - top;
  const scale = Math.min(184 / width, 88 / height);
  return rects.map((r) => ({
    id: r.id,
    style: {
      left: `${(200 - width * scale) / 4 + ((r.x - left) * scale) / 2}%` as const,
      top: `${(100 - height * scale) / 2 + (r.y - top) * scale}%` as const,
      width: `${(r.w * scale) / 2}%` as const,
      height: `${r.h * scale}%` as const,
      borderRadius: r.kind === "ellipse" ? 999 : 2,
      backgroundColor: r.color,
    },
  }));
}
