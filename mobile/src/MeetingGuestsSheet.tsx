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
  guestLinkStateLabel,
  guestStateLabel,
  parseGuestLinks,
  parseIssuedGuestLink,
  parseMeetingGuests,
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

export default function MeetingGuestsSheet({
  company,
  meetingId,
  occurrenceId,
  title,
  canManage,
  onClose,
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  canManage: boolean;
  onClose: () => void;
}) {
  const [guests, setGuests] = useState<MeetingGuest[]>([]);
  const [links, setLinks] = useState<GuestLink[]>([]);
  const [uses, setUses] = useState("1");
  const [expiry, setExpiry] = useState<number | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [issued, setIssued] = useState("");

  const load = useCallback(async () => {
    try {
      setGuests(parseMeetingGuests(await client.request<unknown>(guestLinkPaths.guests(company, meetingId, occurrenceId))));
      if (canManage) setLinks(parseGuestLinks(await client.request<unknown>(guestLinkPaths.links(company, meetingId, occurrenceId))));
    } catch (e) {
      setNotice(errorText(e, "Guests could not be loaded. Retry."));
    }
  }, [company, meetingId, occurrenceId, canManage]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), LOBBY_REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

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
      setIssued("Link created. Share it now: it is shown only once.");
      await Share.share({ message: out.url });
    });
  }

  return (
    <Sheet title={`Guests · ${title}`} onClose={onClose} busy={!!busy}>
      {!!notice && <StatusNotice tone="error">{notice}</StatusNotice>}
      {!!issued && <StatusNotice tone="success">{issued}</StatusNotice>}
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
                  onPress={() => void act("revoke" + l.id, () => client.request(guestLinkPaths.revoke(company, meetingId, l.id), "POST", {}))}
                />
              )}
            </Box>
          ))}
        </Box>
      )}
    </Sheet>
  );
}
