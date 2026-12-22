// T037 on mobile: guests of one meeting occurrence, for members. Everyone
// who can read the meeting sees its lobby with each guest labelled as a
// guest; the organizer also creates guest links (shared once through the
// system share sheet, never stored by the app), revokes them, and admits or
// removes guests. Guests themselves join on the web page the link opens.
import { useCallback, useEffect, useState } from "react";
import { Share } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { StatusNotice } from "./MobileUI";
import { client, NativeApiError } from "./client";
import { copy as copyStyle } from "./copy";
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

type MeetingGuestsSheetProps = {
  company: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  canManage: boolean;
  onClose: () => void;
};

export default function MeetingGuestsSheet(props: MeetingGuestsSheetProps) {
  return <MeetingGuestsSheetContent key={JSON.stringify([props.company, props.meetingId, props.occurrenceId, props.canManage])} {...props} />;
}

function MeetingGuestsSheetContent({
  company,
  meetingId,
  occurrenceId,
  title,
  canManage,
  onClose,
}: MeetingGuestsSheetProps) {
  const [guestPage, setGuestPage] = useState({ guests: [] as MeetingGuest[], nextHistoryCursor: "" });
  const [olderGuests, setOlderGuests] = useState<MeetingGuest[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const guests = mergeMeetingGuestPages(guestPage.guests, olderGuests);
  const nextHistoryCursor = olderCursor ?? guestPage.nextHistoryCursor;
  const [links, setLinks] = useState<GuestLink[]>([]);
  const [uses, setUses] = useState("1");
  const [expiry, setExpiry] = useState<number | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [issued, setIssued] = useState<GuestLink | null>(null);

  const load = useCallback(() =>
    Promise.resolve()
      .then(() => client.request<unknown>(guestLinkPaths.guests(company, meetingId, occurrenceId)))
      .then(async (raw) => {
        setGuestPage(parseGuestHistoryPage(raw));
        if (canManage) {
          const currentLinks = parseGuestLinks(await client.request<unknown>(guestLinkPaths.links(company, meetingId, occurrenceId)));
          setLinks(currentLinks);
          setIssued((current) => current && !guestLinkShareable(current, currentLinks) ? null : current);
        }
      })
      .catch((e) => setNotice(errorText(e, "Guests could not be loaded. Retry."))),
    [company, meetingId, occurrenceId, canManage, setIssued],
  );
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), LOBBY_REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!issued || !guestLinkShareable(issued, links)) return;
    const remaining = Date.parse(links.find((link) => link.id === issued.id)?.expiresAt ?? issued.expiresAt) - Date.now();
    if (remaining > 2_147_483_647) return;
    const timer = setTimeout(() => setIssued(null), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [issued, links]);

  async function act(key: string, run: () => Promise<unknown>) {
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
    const count = Number(uses);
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
      setLabel("");
      setIssued(out.link);
      await Share.share({ message: out.url });
    });
  }

  async function moreHistory() {
    if (!nextHistoryCursor) return;
    await act("history", async () => {
      const page = parseGuestHistoryPage(await client.request<unknown>(guestLinkPaths.guests(company, meetingId, occurrenceId, nextHistoryCursor)));
      setOlderGuests((previous) => mergeMeetingGuestPages(previous, page.guests));
      setOlderCursor(page.nextHistoryCursor);
    });
  }

  return (
    <Sheet title={`Guests · ${title}`} onClose={onClose} busy={!!busy}>
      {!!notice && <StatusNotice tone="error">{notice}</StatusNotice>}
      {issued && guestLinkShareable(issued, links) && <StatusNotice tone="success">Link created and offered to the share sheet. The link is shown only once.</StatusNotice>}
      <Text style={ui.subtitle}>Guests</Text>
      {guests.length === 0 && <Text style={copyStyle.text}>No guests yet.</Text>}
      {guests.map((g) => (
        <Box key={g.id} accessibilityLabel={`${g.displayName}, guest, ${guestStateLabel(g)}`} style={copyStyle.stack}>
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
                      client.request(guestLinkPaths.admit(company, meetingId, g.id), "POST", { expectedVersion: g.version }),
                    )
                  }
                />
              )}
              <Action
                title={g.state === "waiting" ? "Turn away" : "Remove"}
                disabled={!!busy}
                onPress={() =>
                  void act("remove" + g.id, () =>
                    client.request(guestLinkPaths.remove(company, meetingId, g.id), "POST", { expectedVersion: g.version }),
                  )
                }
              />
            </Box>
          )}
        </Box>
      ))}
      {!!nextHistoryCursor && <Action title="Load earlier guests" disabled={!!busy} onPress={() => void moreHistory()} />}
      <Text style={copyStyle.text}>Guests see only this meeting and its meeting chat: no room messages, files, people or other work.</Text>
      {canManage && (
        <Box style={copyStyle.stack}>
          <Text style={ui.subtitle}>Guest links</Text>
          <TextInput accessibilityLabel="Uses" keyboardType="number-pad" value={uses} onChangeText={setUses} />
          <Box style={ui.row}>
            {GUEST_LINK_EXPIRY_CHOICES.map((m) => (
              <Action key={String(m)} title={expiryLabel(m)} selected={expiry === m} onPress={() => setExpiry(m)} />
            ))}
          </Box>
          <TextInput accessibilityLabel="Label" value={label} maxLength={80} onChangeText={setLabel} />
          <Action primary title="Create and share guest link" disabled={!!busy} onPress={() => void issue()} />
          {links.map((l) => (
            <Box key={l.id} accessibilityLabel={`${l.label || "Guest link"}, ${guestLinkStateLabel(l.state)}`} style={ui.row}>
              <Text style={copyStyle.text}>
                {`${l.label || "Guest link"} · ${guestLinkStateLabel(l.state)} · ${l.useCount}/${l.maxUses} used`}
              </Text>
              {l.state !== "revoked" && (
                <Action
                  title="Revoke"
                  disabled={!!busy}
                  onPress={() => void act("revoke" + l.id, async () => {
                    await client.request(guestLinkPaths.revoke(company, meetingId, l.id), "POST", {});
                    setIssued((current) => current?.id === l.id ? null : current);
                  })}
                />
              )}
            </Box>
          ))}
        </Box>
      )}
    </Sheet>
  );
}
