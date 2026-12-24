// M9-T14.1 to .3: people ask to join. Host and co-hosts see them, the oldest first, in one card. The first answer
// counts. After 15 seconds the card folds away and the line of notices tells it.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { captionsActive, type CaptionSessionView } from "../../../../../shared/communication/callCaptions";
import { guestLinkPaths, parseMeetingGuest } from "../../../../../shared/communication/meetingGuests";
import {
  lobbyErrorText,
  lobbyPaths,
  parseLobbyEntry,
  parseMeetingLobby,
  type LobbyEntry,
} from "../../../../../shared/communication/meetingLobby";
import { nativeCaptionApi } from "../../../callCaptionsClient";
import { client, NativeApiError } from "../../../client";
import { stay } from "../../../ui/theme";
import type { useLobby } from "../useLobby";
import { knockKey, knocksOf, type Knock } from "./knocks";
import { useKnockResult, type InRoom } from "./useKnockResult";
import { useKnockSound } from "./useKnockSound";

export interface KnocksOptions {
  company: string;
  meetingId: string;
  occurrenceId: string;
  /** The waiting room that the page reads already, so that it is read once. */
  lobby: Pick<ReturnType<typeof useLobby>, "lobby" | "waiting" | "host" | "refresh">;
  /** The name of a colleague. Guests bring their own name. */
  nameOf: (userId: string) => string;
  /** The running call. Before the meeting there is none: no sound, and captions cannot be on. */
  callId?: string;
  /** Looks for the person in the room, with the real microphone. */
  inRoom?: InRoom;
}

export type KnockAnswer = "admit" | "reject";

/** Why the answer did not count yet. It stands on the card of this person. */
export interface KnockProblem {
  key: string;
  text: string;
  /** captions: they can be turned off from here. seats: the number of seats must grow first. */
  next?: "captions" | "seats";
}

const FULL = ["meeting_full", "lobby_full"];
const NOT_WAITING = [
  "lobby_not_waiting",
  "guest_not_waiting",
  "lobby_entry_ended",
  "guest_session_ended",
  "lobby_not_active",
  "guest_not_active",
  "version_conflict",
  "conflict",
];
const NOT_SENT = "Your answer was not sent. Check your connection, then try again.";

const codeOf = (e: unknown) => (e instanceof NativeApiError ? e.code : "");

export function useKnocks({ company, meetingId, occurrenceId, lobby, nameOf, callId, inRoom }: KnocksOptions) {
  const { host, refresh } = lobby;
  const result = useKnockResult(callId ? inRoom : undefined);
  // Requests that got an answer from here. The next read of the waiting room takes them away
  const [answered, setAnswered] = useState<readonly string[]>([]);
  const [folded, setFolded] = useState<readonly string[]>([]);
  const [silent, setSilent] = useState<readonly string[]>([]);
  const [sending, setSending] = useState<{ key: string; answer: KnockAnswer } | null>(null);
  const [problem, setProblem] = useState<KnockProblem | null>(null);
  // Set before the first await: a second tap can come before the next render
  const running = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const knocks = knocksOf(host ? lobby.waiting : [], answered, nameOf);
  const keys = knocks.map(({ key }) => key);
  const asked = problem && keys.includes(problem.key) ? problem : null;
  // A new person opens the card again. It never folds away under a finger or a question
  const open = keys.length > 0 && (!!sending || !!asked || keys.some((key) => !folded.includes(key)));

  useKnockSound(callId ? keys : [], silent);

  const all = keys.join(" ");
  const held = !!sending || !!asked;
  useEffect(() => {
    if (!all || held) return;
    const timer = setTimeout(() => setFolded(all.split(" ")), stay.guestRequest);
    return () => clearTimeout(timer);
  }, [all, held]);

  // Another host was faster while this person was on the card
  const entries = lobby.lobby?.entries;
  const shown = useRef<readonly Knock[]>([]);
  const compare = useEffectEvent(() => {
    const before = shown.current;
    if (!host || !entries) {
      shown.current = [];
      return;
    }
    shown.current = open ? knocks : [];
    const gone = before.find(
      ({ key, entry }) =>
        !keys.includes(key) &&
        !answered.includes(key) &&
        sending?.key !== key &&
        entries.some((one) => one.id === entry.id && one.state === "admitted"),
    );
    if (gone) result.settled(gone, true);
  });
  useEffect(() => {
    compare();
  }, [entries, host, open]);

  const done = (knock: Knock) => {
    setAnswered((old) => [...old, knock.key]);
    void refresh();
  };

  /** The server says that this request is not open any more: find out why. */
  async function explain(knock: Knock) {
    let now: LobbyEntry | undefined;
    try {
      const view = parseMeetingLobby(await client.request<unknown>(lobbyPaths.view(company, meetingId, occurrenceId)));
      now = view?.entries.find(({ id }) => id === knock.entry.id);
    } catch {
      setProblem({ key: knock.key, text: NOT_SENT });
      return;
    }
    if (!alive.current) return;
    if (now?.state === "waiting") {
      // The person asked anew. The card shows the new request, and the host answers that one
      void refresh();
      return;
    }
    done(knock);
    result.settled(knock, now?.state === "admitted");
  }

  async function undo(knock: Knock, version: number) {
    try {
      const answer = await client.request<{ guest?: unknown }>(
        guestLinkPaths.undo(company, meetingId, knock.entry.id),
        "POST",
        { expectedVersion: version },
      );
      const guest = parseMeetingGuest(answer.guest);
      if (guest) setSilent((old) => [...old, knockKey(guest)]);
      result.undone(knock);
    } catch (e) {
      result.undone(knock, lobbyErrorText(codeOf(e), "Check your connection. The person can also ask again."));
    }
    void refresh();
  }

  const captions = nativeCaptionApi(company);
  /** True: the guest cannot come in now, and the card says why. Guests are never put into captions. */
  async function captionsStop(knock: Knock): Promise<boolean> {
    if (!knock.entry.guest || !callId) return false;
    let session: CaptionSessionView | null;
    try {
      session = (await captions.status(callId)).session;
    } catch (e) {
      // No captions on this server, or not for this person
      if (e instanceof NativeApiError && (e.status === 403 || e.status === 404)) return false;
      setProblem({ key: knock.key, text: NOT_SENT });
      return true;
    }
    if (!captionsActive(session)) return false;
    const { key, short } = knock;
    setProblem(
      session.canStop
        ? { key, text: `Captions are on. Turn them off to let ${short} in.`, next: "captions" }
        : { key, text: `Captions are on. The person who started them must turn them off before ${short} can come in.` },
    );
    return true;
  }

  async function send(knock: Knock, answer: KnockAnswer) {
    try {
      const reply = await client.request<{ entry?: unknown }>(
        lobbyPaths.decide(company, meetingId, knock.entry.id, answer),
        "POST",
        { expectedVersion: knock.entry.version },
      );
      if (answer === "admit") result.approved(knock);
      else {
        // Only a server that counts the requests can also undo a no
        const counts = knock.entry.guest && knock.entry.requests !== undefined;
        const version = counts ? parseLobbyEntry(reply?.entry)?.version : undefined;
        result.refused(knock, version === undefined ? undefined : () => void undo(knock, version));
      }
      done(knock);
    } catch (e) {
      if (!alive.current) return;
      const code = codeOf(e);
      if (FULL.includes(code))
        setProblem({ key: knock.key, text: `The meeting is full. Add seats to let ${knock.short} in.`, next: "seats" });
      else if (NOT_WAITING.includes(code)) await explain(knock);
      else setProblem({ key: knock.key, text: code ? lobbyErrorText(code, (e as Error).message || NOT_SENT) : NOT_SENT });
    }
  }

  /** One tap is one answer: nothing else is sent until the server has replied. */
  async function answerOnce(knock: Knock, answer: KnockAnswer, run: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setProblem(null);
    setSending({ key: knock.key, answer });
    try {
      await run();
    } finally {
      running.current = false;
      setSending(null);
    }
  }

  return {
    /** The oldest first. Empty for everybody who is not host or co-host. */
    knocks,
    open,
    /** For the line of notices ("1 person is waiting to join"): those who wait while the card is away. */
    folded: open ? [] : knocks.map(({ entry }) => entry.id),
    problem: asked,
    sending,
    approve: (knock: Knock) =>
      void answerOnce(knock, "admit", async () => {
        if (!(await captionsStop(knock))) await send(knock, "admit");
      }),
    reject: (knock: Knock) => void answerOnce(knock, "reject", () => send(knock, "reject")),
    turnOffCaptions: (knock: Knock) =>
      void answerOnce(knock, "admit", async () => {
        if (callId) {
          try {
            const { session } = await captions.status(callId);
            if (captionsActive(session)) await captions.stop(callId, session.id);
          } catch {
            setProblem({ key: knock.key, text: "The captions are still on. Try again.", next: "captions" });
            return;
          }
        }
        await send(knock, "admit");
      }),
  };
}
