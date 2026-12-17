// Who holds the stage while people talk (Connect 2.0 T041.01). LiveKit reports
// the active speakers several times a second; following them directly makes the
// stage jump on every cough. One person is active at a time: another takes
// over only after the active one stopped and they have been talking for
// SPEAKER_SWITCH_MS. A pause changes nothing.

/** How long someone else must talk before the stage moves to them. */
export const SPEAKER_SWITCH_MS = 1_200;

export interface SpeakerState {
  /** The steady active speaker (stays through silence). */
  active?: string;
  candidate?: string;
  candidateSince: number;
}

export const initialSpeakers: SpeakerState = Object.freeze({ candidateSince: 0 });

/**
 * The next state for a report of remote people talking (loudest first) at
 * `now`. `present` answers whether someone is still in the call.
 */
export function nextSpeakers(
  state: SpeakerState,
  speaking: readonly string[],
  now: number,
  present: (identity: string) => boolean = () => true,
): SpeakerState {
  const active = state.active !== undefined && present(state.active) ? state.active : undefined;
  if (active === undefined) return speaking.length ? { active: speaking[0], candidateSince: 0 } : settled(state, active);
  if (!speaking.length || speaking.includes(active)) return settled(state, active);
  const candidate = state.candidate !== undefined && speaking.includes(state.candidate) ? state.candidate : speaking[0];
  if (candidate !== state.candidate) return { active, candidate, candidateSince: now };
  return now - state.candidateSince >= SPEAKER_SWITCH_MS ? { active: candidate, candidateSince: 0 } : state;
}

function settled(state: SpeakerState, active: string | undefined): SpeakerState {
  return state.active === active && state.candidate === undefined ? state : { active, candidateSince: 0 };
}

export interface SpeakerRoomLike {
  on?(event: string, listener: (...args: any[]) => void): unknown;
  off?(event: string, listener: (...args: any[]) => void): unknown;
  localParticipant?: { identity?: string };
  remoteParticipants?: Map<string, unknown>;
  /** The people talking now, loudest first. */
  activeSpeakers?: { identity?: string; isLocal?: boolean }[];
}

/** livekit-client RoomEvent values (checked against the SDK in the web suite). */
export const SPEAKER_ROOM_EVENTS = {
  ActiveSpeakersChanged: "activeSpeakersChanged",
  ParticipantDisconnected: "participantDisconnected",
} as const;

export interface SpeakerWatchOptions {
  now?: () => number;
  /** Runs fn once after ms; returns a cancel function (injectable for tests). */
  after?: (fn: () => void, ms: number) => () => void;
}

/** Follows a room's speakers; `onActive` gets the steady active speaker when it changes. */
export function watchActiveSpeaker(
  room: SpeakerRoomLike,
  onActive: (identity: string | undefined) => void,
  options: SpeakerWatchOptions = {},
): () => void {
  const now = options.now ?? (() => Date.now());
  const after =
    options.after ??
    ((fn: () => void, ms: number) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    });
  let state = initialSpeakers;
  let speaking: string[] = [];
  let cancel: (() => void) | undefined;
  const present = (identity: string) => !room.remoteParticipants || room.remoteParticipants.has(identity);
  const step = () => {
    cancel?.();
    cancel = undefined;
    const before = state.active;
    state = nextSpeakers(state, speaking, now(), present);
    // LiveKit reports changes only: look again when the wait is over.
    if (state.candidate !== undefined)
      cancel = after(step, Math.max(1, SPEAKER_SWITCH_MS - (now() - state.candidateSince)));
    if (state.active !== before) onActive(state.active);
  };
  const changed = (list: { identity?: string; isLocal?: boolean }[] | undefined) => {
    const own = room.localParticipant?.identity;
    speaking = (list ?? [])
      .filter((p) => !p.isLocal && !!p.identity && p.identity !== own)
      .map((p) => p.identity as string);
    step();
  };
  const gone = (participant: { identity?: string } | undefined) => {
    speaking = speaking.filter((identity) => identity !== participant?.identity);
    step();
  };
  // LiveKit reports changes only: whoever talks already is read here.
  changed(room.activeSpeakers);
  room.on?.(SPEAKER_ROOM_EVENTS.ActiveSpeakersChanged, changed);
  room.on?.(SPEAKER_ROOM_EVENTS.ParticipantDisconnected, gone);
  return () => {
    cancel?.();
    room.off?.(SPEAKER_ROOM_EVENTS.ActiveSpeakersChanged, changed);
    room.off?.(SPEAKER_ROOM_EVENTS.ParticipantDisconnected, gone);
  };
}
