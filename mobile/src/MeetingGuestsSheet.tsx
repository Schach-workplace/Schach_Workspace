// T037 on mobile: guests of one meeting occurrence, for members. Everyone
// who can read the meeting sees the roster. The one-time guest URL lives
// only in this sheet so a cancelled OS share can be retried without a new link.
import { useCallback, useEffect, useRef, useState } from "react";
import { useMeetingPoll } from "./useMeetingPoll";
import { Share } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { StatusNotice } from "./MobileUI";
import { client, NativeApiError } from "./client";
import { copy as copyStyle } from "./copy";
import { isRefused, notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
import {
  GUEST_LINK_EXPIRY_CHOICES,
  guestErrorText,
  guestLinkPaths,
  guestLinkProblem,
  guestLinkRequest,
  guestLinkShareable,
  guestLinkStateLabel,
  guestStateLabel,
  parseGuestLinks,
  parseIssuedGuestLink,
  parseGuestHistoryPage,
  mergeMeetingGuestPages,
  type GuestLink,
  type MeetingGuest,
} from "../../shared/communication/meetingGuests";

const LOBBY_REFRESH_MS = 5000;

function errorText(e: unknown, fallback: string) {
  if (e instanceof NativeApiError) return guestErrorText(e.code, e.message || fallback);
  return (e as Error)?.message || fallback;
}

function expiryLabel(minutes: number | null) {
  if (minutes === null) return "Until it ends";
  if (minutes === 60) return "1 hour";
  if (minutes === 24 * 60) return "1 day";
  return `${Math.round(minutes / (24 * 60))} days`;
}

function describeReadError(e: unknown) {
  return isRefused(e) ? notAvailableText : errorText(e, "Guests could not be loaded. Retry.");
}

type MeetingGuestsSheetProps = {
  reconnecting?: boolean;
  onInviteMembers?: () => void;
  retryMembers?: () => void;
  company: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  canManage: boolean;
  onClose: () => void;
};

export default function MeetingGuestsSheet(props: MeetingGuestsSheetProps) {
  return (
    <MeetingGuestsSheetContent
      key={JSON.stringify([props.company, props.meetingId, props.occurrenceId, props.canManage])}
      {...props}
    />
  );
}

function MeetingGuestsSheetContent({
  company,
  meetingId,
  occurrenceId,
  title,
  canManage,
  reconnecting = false,
  onInviteMembers,
  retryMembers,
  onClose,
}: MeetingGuestsSheetProps) {
  const [olderGuests, setOlderGuests] = useState<MeetingGuest[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const read = useCallback(async () => {
    const [raw, list] = await Promise.all([
      client.request<{ guests?: unknown }>(guestLinkPaths.guests(company, meetingId, occurrenceId)),
      canManage ? client.request<{ links?: unknown }>(guestLinkPaths.links(company, meetingId, occurrenceId)) : null,
    ]);
    if (!Array.isArray(raw?.guests) || (canManage && !Array.isArray(list?.links))) {
      throw Error("The meeting guest list could not be read.");
    }
    return { ...parseGuestHistoryPage(raw), links: parseGuestLinks(list) };
  }, [company, meetingId, occurrenceId, canManage]);
  const { data, error: readError, denied, refresh: load } = useMeetingPoll(read, LOBBY_REFRESH_MS, describeReadError);
  const guests = data ? mergeMeetingGuestPages(data.guests, olderGuests) : [];
  const nextHistoryCursor = olderCursor ?? data?.nextHistoryCursor;
  const links = data?.links;
  const ready = !!data && !readError && !reconnecting;
  const [uses, setUses] = useState("1");
  const [expiry, setExpiry] = useState<number | null>(null);
  const [label, setLabel] = useState("");
  // Uses and expiry stay after a link was made, so they are compared with the last link
  const [unchanged, setUnchanged] = useState<{ uses: string; expiry: number | null }>({ uses: "1", expiry: null });
  const typed = !!label || uses !== unchanged.uses || expiry !== unchanged.expiry;
  const sent = useUnsavedForm(typed);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [issued, setIssued] = useState<{ link: GuestLink; url: string } | null>(null);
  const [shareStatus, setShareStatus] = useState<"offered" | "cancelled" | "failed" | null>(null);
  const [reveal, setReveal] = useState(false);
  if (denied && (olderGuests.length || olderCursor !== null)) {
    setOlderGuests([]);
    setOlderCursor(null);
  }
  if (denied && typed) {
    setLabel("");
    setUses(unchanged.uses);
    setExpiry(unchanged.expiry);
  }
  if (issued && (denied || !guestLinkShareable(issued.link, links))) setIssued(null);
  useEffect(() => {
    if (!issued) return;
    const current = links?.find((item) => item.id === issued.link.id);
    const remaining = Date.parse((current ?? issued.link).expiresAt) - Date.now();
    if (remaining > 2_147_483_647) return;
    const timer = setTimeout(() => setIssued(null), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [issued, links]);

  async function offer(url: string) {
    setShareStatus(null);
    try {
      const result = await Share.share({ message: url });
      setShareStatus(result.action === "dismissedAction" ? "cancelled" : "offered");
    } catch {
      setShareStatus("failed");
    }
  }

  async function act(key: string, run: () => Promise<unknown>) {
    if (!ready || busy) return;
    setBusy(key);
    setNotice("");
    try {
      await run();
    } catch (e) {
      setNotice(errorText(e, "The change could not be saved. Retry."));
    } finally {
      setBusy("");
      void load();
    }
  }

  async function issue() {
    const count = /^\d+$/.test(uses.trim()) ? Number(uses) : NaN;
    const problem = guestLinkProblem(count, label);
    if (problem) {
      setNotice(problem);
      return;
    }
    await act("issue", async () => {
      const out = parseIssuedGuestLink(
        await client.request<unknown>(
          guestLinkPaths.links(company, meetingId),
          "POST",
          guestLinkRequest({ occurrenceId, maxUses: count, expiresInMinutes: expiry, label }),
        ),
      );
      if (!out) throw new Error("The link could not be read.");
      if (!mounted.current || out.link.occurrenceId !== occurrenceId || !guestLinkShareable(out.link)) return;
      sent();
      setUnchanged({ uses, expiry });
      setLabel("");
      setReveal(false);
      setIssued({ link: out.link, url: out.url });
      await offer(out.url);
    });
  }

  async function moreHistory() {
    if (!nextHistoryCursor) return;
    await act("history", async () => {
      const page = parseGuestHistoryPage(
        await client.request<unknown>(guestLinkPaths.guests(company, meetingId, occurrenceId, nextHistoryCursor)),
      );
      setOlderGuests((previous) => mergeMeetingGuestPages(previous, page.guests));
      setOlderCursor(page.nextHistoryCursor);
    });
  }

  return (
    <Sheet title={`Guests · ${title}`} onClose={onClose} busy={!!busy}>
      {!!notice && <StatusNotice tone="error">{notice}</StatusNotice>}
      {!!readError && (
        <StatusNotice tone="error" action={<Action title="Retry guests" onPress={() => void load()} />}>
          {readError}
        </StatusNotice>
      )}
      {!data && !readError && <Text style={ui.subtitle}>Loading guests…</Text>}
      {reconnecting && <Text style={ui.subtitle}>Rechecking access…</Text>}
      {retryMembers && !reconnecting && !denied && (
        <StatusNotice tone="error" action={<Action title="Retry meeting" onPress={retryMembers} />}>
          Could not check who can invite members.
        </StatusNotice>
      )}
      {onInviteMembers && !reconnecting && !denied && (
        <Action title="Invite conversation members" disabled={!!busy} onPress={onInviteMembers} />
      )}
      {ready && (
        <>
          {issued && guestLinkShareable(issued.link, links) && (
            <Box style={copyStyle.stack}>
              <StatusNotice tone={shareStatus === "failed" ? "error" : "neutral"}>
                {shareStatus === "failed"
                  ? "Link created. Sharing failed. Try again or copy the link."
                  : shareStatus === "cancelled"
                    ? "Sharing cancelled. The guest link is still active."
                    : shareStatus === "offered"
                      ? "Link created. Check your sharing app for delivery."
                      : "Link created."}
              </StatusNotice>
              <Text style={ui.subtitle}>
                This link is shown only once. Copy it before closing, switching to member invitations or creating a new
                link.
              </Text>
              <Box style={ui.row}>
                <Action
                  title="Share again"
                  disabled={!!busy}
                  onPress={() => {
                    if (guestLinkShareable(issued.link, links)) void act("share", () => offer(issued.url));
                  }}
                />
                <Action
                  title={reveal ? "Hide link" : "Show link to copy"}
                  disabled={!!busy}
                  onPress={() => setReveal(!reveal)}
                />
              </Box>
              {reveal && (
                <Text selectable style={copyStyle.text}>
                  {issued.url}
                </Text>
              )}
            </Box>
          )}
          {canManage && (
            <Box style={copyStyle.stack}>
              <Text style={ui.subtitle}>Guest links</Text>
              <Text style={ui.subtitle}>
                Guests open the link in a browser and enter their name. They can join after a host admits them.
              </Text>
              <Text style={copyStyle.text}>Maximum uses (1–50)</Text>
              <TextInput
                style={ui.input}
                accessibilityLabel="Uses"
                keyboardType="number-pad"
                editable={!busy}
                value={uses}
                onChangeText={setUses}
              />
              <Box style={ui.row}>
                {GUEST_LINK_EXPIRY_CHOICES.map((m) => (
                  <Action
                    key={String(m)}
                    title={expiryLabel(m)}
                    disabled={!!busy}
                    selected={expiry === m}
                    onPress={() => setExpiry(m)}
                  />
                ))}
              </Box>
              <Text style={copyStyle.text}>Link label (optional)</Text>
              <TextInput
                style={ui.input}
                accessibilityLabel="Label"
                editable={!busy}
                value={label}
                maxLength={80}
                onChangeText={setLabel}
              />
              <Action primary title="Create and share guest link" disabled={!!busy} onPress={() => void issue()} />
              {links?.map((l) => (
                <Box
                  key={l.id}
                  accessibilityLabel={`${l.label || "Guest link"}, ${guestLinkStateLabel(l.state)}`}
                  style={ui.row}
                >
                  <Text style={copyStyle.text}>
                    {`${l.label || "Guest link"} · ${guestLinkStateLabel(l.state)} · ${l.useCount}/${l.maxUses} used · Expires ${new Date(l.expiresAt).toLocaleString()}`}
                  </Text>
                  {l.state !== "revoked" && (
                    <Action
                      title="Revoke"
                      disabled={!!busy}
                      onPress={() =>
                        void act("revoke" + l.id, async () => {
                          await client.request(guestLinkPaths.revoke(company, meetingId, l.id), "POST", {});
                          setIssued((current) => (current?.link.id === l.id ? null : current));
                        })
                      }
                    />
                  )}
                </Box>
              ))}
            </Box>
          )}
          <Text style={ui.subtitle}>Guests</Text>
          {guests.length === 0 && <Text style={copyStyle.text}>No guests yet.</Text>}
          {guests.map((g) => (
            <Box
              key={g.id}
              accessibilityLabel={`${g.displayName}, guest, ${guestStateLabel(g)}`}
              style={copyStyle.stack}
            >
              <Text style={ui.title}>{`${g.displayName} · Guest`}</Text>
              <Text style={copyStyle.text}>{guestStateLabel(g)}</Text>
              {canManage && (g.state === "waiting" || g.state === "admitted") && (
                <Box style={ui.row}>
                  {g.state === "waiting" && (
                    <Action
                      primary
                      title="Admit"
                      disabled={!!busy}
                      onPress={() =>
                        void act("admit" + g.id, () =>
                          client.request(guestLinkPaths.admit(company, meetingId, g.id), "POST", {
                            expectedVersion: g.version,
                          }),
                        )
                      }
                    />
                  )}
                  <Action
                    title={g.state === "waiting" ? "Turn away" : "Remove"}
                    disabled={!!busy}
                    onPress={() =>
                      void act("remove" + g.id, () =>
                        client.request(guestLinkPaths.remove(company, meetingId, g.id), "POST", {
                          expectedVersion: g.version,
                        }),
                      )
                    }
                  />
                </Box>
              )}
            </Box>
          ))}
          {!!nextHistoryCursor && (
            <Action title="Load earlier guests" disabled={!!busy} onPress={() => void moreHistory()} />
          )}
          <Text style={copyStyle.text}>
            Guests see only this meeting and its meeting chat: no room messages, files, people or other work.
          </Text>
        </>
      )}
    </Sheet>
  );
}
