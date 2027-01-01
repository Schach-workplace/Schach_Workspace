// M9-T04.1: the guest links and the guests of one date of a meeting. The server shows the address of a link only once.
// It gives access to the meeting, so it lives only in the memory of the open sheet and is never written anywhere.
// The caller gives its component a key of company, meeting, date and right, so nothing goes over to another meeting.
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Platform, Share } from "react-native";
import {
  DEFAULT_GUEST_LINK_USES,
  guestErrorText,
  guestLinkPaths,
  guestLinkProblem,
  guestLinkRequest,
  guestLinkShareable,
  mergeMeetingGuestPages,
  parseGuestHistoryPage,
  mergeGuestLinkPages,
  parseGuestLinkPage,
  parseIssuedGuestLink,
  parseMeetingGuest,
  type GuestLink,
  type MeetingGuest,
} from "../../../../shared/communication/meetingGuests";
import { clearDraft, readDraft, writeDraft, type DraftScope } from "../../../../shared/communication/drafts";
import { client, NativeApiError } from "../../client";
import { withinMeetingDecisionDeadline } from "../../../../shared/communication/meetingDecisions";
import { useMeetingDecisions } from "../../useMeetingDecisions";
import { useMeetingPoll } from "../../useMeetingPoll";
import { isRefused, notAvailableText } from "../shell/accessRule";
import { useUnsavedForm } from "../shell/unsavedForm";

const REFRESH_MS = 5000;
const LONGEST_TIMER_MS = 2_147_483_647;

export const GUEST_COUNTS = [1, 5, 10, 15, 25, 50, 100, 500] as const;
/** "Works for", in minutes. null: until the meeting ends. */
export type LinkEnd = null | 60 | 1440;
export type ShareWay = "message" | "email" | "other";

// The words of this page where the shared ones say it harder
const refusals: Record<string, string> = {
  too_many_guest_links: "This meeting already has 20 open links. Stop one first.",
  guest_link_revoked: "This link is stopped already.",
};

function words(e: unknown, fallback: string): string {
  if (e instanceof NativeApiError) return refusals[e.code] ?? guestErrorText(e.code, e.message || fallback);
  return (e as Error)?.message || fallback;
}
const readWords = (e: unknown) => (isRefused(e) ? notAvailableText : words(e, "The guests did not load. Try again."));

export interface GuestLinksOptions {
  company: string;
  meetingId: string;
  occurrenceId: string;
  /** Read the links too. Only the organizer and the host may, the server refuses everyone else. */
  withLinks: boolean;
  /** The access is checked again, for example in a call that comes back. */
  reconnecting?: boolean;
}

type Issued = { link: GuestLink; url: string; given: boolean };
type Place = Pick<GuestLinksOptions, "company" | "meetingId" | "occurrenceId">;
// Sharing opens another app, so the page of the meeting goes and comes back. The server never gives the address again.
// It stays in the memory of the app, never in its storage, until the sheet is closed or the person signs out
const issuedScope = ({ company, meetingId, occurrenceId }: Place): DraftScope => ({
  serverOrigin: client.endpoint,
  companyId: company,
  userId: "",
  conversationId: "guest-link:" + meetingId,
  threadRootId: "input:" + occurrenceId,
});
/** The new link of this date whose sheet was not closed yet. */
export function keptGuestLink(place: Place): Issued | null {
  const { body } = readDraft(issuedScope(place));
  return body ? (JSON.parse(body) as Issued) : null;
}

export function useGuestLinks({ company, meetingId, occurrenceId, withLinks, reconnecting = false }: GuestLinksOptions) {
  const [older, setOlder] = useState<MeetingGuest[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [olderLinks, setOlderLinks] = useState<GuestLink[]>([]);
  const [olderLinkCursor, setOlderLinkCursor] = useState<string | null>(null);
  const read = useCallback(async () => {
    const [raw, list] = await Promise.all([
      client.request<{ guests?: unknown }>(guestLinkPaths.guests(company, meetingId, occurrenceId)),
      withLinks ? client.request<{ links?: unknown }>(guestLinkPaths.links(company, meetingId, occurrenceId)) : null,
    ]);
    if (!Array.isArray(raw?.guests) || (withLinks && !Array.isArray(list?.links)))
      throw new Error("The guests did not load. Try again.");
    return { ...parseGuestHistoryPage(raw), ...parseGuestLinkPage(list) };
  }, [company, meetingId, occurrenceId, withLinks]);
  const { data, error: readProblem, denied, refresh, apply } = useMeetingPoll(read, REFRESH_MS, readWords);
  const links = data?.links;
  const next = cursor ?? data?.nextHistoryCursor;
  const nextLink = olderLinkCursor ?? data?.nextLinkCursor;
  const ready = !!data && !readProblem && !reconnecting;

  const [uses, setUses] = useState<number>(DEFAULT_GUEST_LINK_USES);
  const [end, setEnd] = useState<LinkEnd>(null);
  const [label, setLabel] = useState("");
  const typed = !!label;
  const sent = useUnsavedForm(typed);
  const [busy, setBusy] = useState("");
  const decisions = useMeetingDecisions(company, meetingId, occurrenceId);
  const { pending, errors: rowErrors } = decisions;
  const [problem, setProblem] = useState("");
  const [issued, setIssued] = useState<Issued | null>(() =>
    withLinks ? keptGuestLink({ company, meetingId, occurrenceId }) : null,
  );
  useEffect(() => {
    if (!withLinks) return;
    const scope = issuedScope({ company, meetingId, occurrenceId });
    if (issued) writeDraft(scope, { body: JSON.stringify(issued) });
    else clearDraft(scope);
  }, [issued, withLinks, company, meetingId, occurrenceId]);

  if (denied && (older.length || cursor !== null)) {
    setOlder([]);
    setCursor(null);
  }
  if (denied && (olderLinks.length || olderLinkCursor !== null)) {
    setOlderLinks([]);
    setOlderLinkCursor(null);
  }
  if (denied && typed) setLabel("");
  if (issued && (denied || !guestLinkShareable(issued.link, links))) setIssued(null);

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!issued) return;
    const now = links?.find((one) => one.id === issued.link.id) ?? issued.link;
    const left = Date.parse(now.expiresAt) - Date.now();
    if (left > LONGEST_TIMER_MS) return;
    const timer = setTimeout(() => setIssued(null), Math.max(0, left));
    return () => clearTimeout(timer);
  }, [issued, links]);

  const running = useRef(false);
  async function act(key: string, send: () => Promise<unknown>): Promise<boolean> {
    if (!ready || running.current) return false;
    running.current = true;
    setBusy(key);
    setProblem("");
    try {
      await send();
      return true;
    } catch (e) {
      setProblem(words(e, "This was not saved. Try again."));
      return false;
    } finally {
      running.current = false;
      setBusy("");
      void refresh();
    }
  }
  const post = (path: string, body: object) => client.request<unknown>(path, "POST", body);

  async function decide(guest: MeetingGuest, action: "admit" | "remove") {
    if (!ready) return false;
    return decisions.run(guest.id, async () => {
      try {
        const path = action === "admit" ? guestLinkPaths.admit : guestLinkPaths.remove;
        const response = await withinMeetingDecisionDeadline((signal) => client.request<{ guest?: unknown }>(
          path(company, meetingId, guest.id), "POST", { expectedVersion: guest.version }, signal,
        ));
        const row = parseMeetingGuest(response?.guest);
        if (row) apply((before) => ({ ...before, guests: before.guests.map((item) => item.id === row.id && item.version < row.version ? row : item) }));
      } catch (error) {
        throw new Error(words(error, "The decision could not be confirmed. Try again."));
      } finally {
        await refresh();
      }
    });
  }

  // Not in `act`: the list asks for earlier guests by itself, and a tap on Approve must work meanwhile
  const reading = useRef(false);
  const [earlierBusy, setEarlierBusy] = useState(false);
  const [earlierProblem, setEarlierProblem] = useState("");
  async function readEarlier(from: string) {
    if (!ready || reading.current) return;
    reading.current = true;
    setEarlierBusy(true);
    setEarlierProblem("");
    try {
      const page = parseGuestHistoryPage(
        await client.request<unknown>(guestLinkPaths.guests(company, meetingId, occurrenceId, from)),
      );
      setOlder((before) => mergeMeetingGuestPages(before, page.guests));
      setCursor(page.nextHistoryCursor);
    } catch (e) {
      setEarlierProblem(words(e, "The guests did not load. Try again."));
    } finally {
      reading.current = false;
      setEarlierBusy(false);
      void refresh();
    }
  }

  return {
    guests: data ? mergeMeetingGuestPages(data.guests, older) : [],
    /** Current links followed by the loaded pages of older links. */
    links: data ? mergeGuestLinkPages(data.links, olderLinks) : [],
    hasEarlierLinks: !!nextLink,
    loadEarlierLinks: () => nextLink && act("link-history", async () => {
      const page = parseGuestLinkPage(await client.request<unknown>(guestLinkPaths.links(company, meetingId, occurrenceId, nextLink)));
      setOlderLinks((before) => mergeGuestLinkPages(before, page.links));
      setOlderLinkCursor(page.nextLinkCursor);
    }),
    loading: !data && !readProblem,
    /** false: what is here may be old, so nothing can be changed. */
    ready,
    /** Not for this person any more. */
    denied,
    readProblem,
    problem,
    busy,
    pending,
    rowErrors,
    retry: () => void refresh(),

    uses,
    setUses,
    end,
    setEnd,
    label,
    setLabel,
    labelProblem: guestLinkProblem(1, label) ? "Use at most 80 characters." : "",
    /** The new link with its address, until it ends or the sheet closes. `given`: copied or sent to an app. */
    issued: issued && { ...issued, link: links?.find((one) => one.id === issued.link.id) ?? issued.link },
    markGiven: () => setIssued((now) => now && { ...now, given: true }),
    /** Shows the form for one more link. The address of the last one is gone then. */
    startAnother: () => setIssued(null),
    /** The sheet closes: from now on nobody can see the address again. */
    forgetIssued: () => clearDraft(issuedScope({ company, meetingId, occurrenceId })),
    issue: () => {
      if (guestLinkProblem(uses, label)) return Promise.resolve(false);
      return act("issue", async () => {
        const answer = parseIssuedGuestLink(
          await post(
            guestLinkPaths.links(company, meetingId),
            guestLinkRequest({ occurrenceId, maxUses: uses, expiresInMinutes: end, label }),
          ),
        );
        if (!answer) throw new Error("The link did not arrive. Try again.");
        if (!mounted.current || answer.link.occurrenceId !== occurrenceId || !guestLinkShareable(answer.link)) return;
        sent();
        setLabel("");
        setIssued({ link: answer.link, url: answer.url, given: false });
      });
    },
    stop: (link: string) =>
      act("stop" + link, async () => {
        await post(guestLinkPaths.revoke(company, meetingId, link), {});
        setOlderLinks((previous) => previous.map((row) => row.id === link ? { ...row, state: "revoked" } : row));
        setIssued((now) => (now?.link.id === link ? null : now));
      }),
    admit: (guest: MeetingGuest) => decide(guest, "admit"),
    remove: (guest: MeetingGuest) => decide(guest, "remove"),
    /** null: there are no earlier guests. */
    loadEarlier: next ? () => readEarlier(next) : null,
    earlierBusy,
    earlierProblem,
  };
}

/**
 * Opens an app with the address in it. Without that app the phone shows its own list of apps.
 * @returns false when the person closed the list without choosing.
 */
export async function shareAddress(way: ShareWay, address: string, title: string): Promise<boolean> {
  const body = encodeURIComponent(address);
  const app =
    way === "message"
      ? `sms:${Platform.OS === "ios" ? "&" : "?"}body=${body}`
      : way === "email"
        ? `mailto:?subject=${encodeURIComponent(title)}&body=${body}`
        : "";
  if (app) {
    const opened = await Linking.openURL(app).then(
      () => true,
      () => false,
    );
    if (opened) return true;
  }
  const answer = await Share.share({ message: address });
  return answer.action !== "dismissedAction";
}
