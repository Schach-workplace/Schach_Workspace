// T052 (native parity with frontend ExternalGuests): who from outside the
// company reads this channel. Everyone in the channel sees them; a company
// admin in the channel also invites and ends access. The invitation link is
// shown once and never stored; the admin hands it over. The guest itself uses
// the web page the link opens.
import { useCallback, useEffect, useState } from "react";
import { Share } from "react-native";
import { Box, Text, TextInput } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";
import {
  EXTERNAL_CHANNEL_BADGE,
  EXTERNAL_CHANNEL_NOTICE,
  EXTERNAL_DAY_CHOICES,
  externalBadge,
  externalGuestStateText,
  externalGuestsPath,
  externalInviteProblem,
  externalRevokePath,
  parseExternalGuests,
  parseIssuedInvitation,
  type ExternalGuestList,
  type IssuedExternalInvitation,
} from "../../shared/communication/externalChannels";

/** Above the composer, for everyone who posts into a shared channel. */
export function ExternalChannelNotice() {
  return (
    <Text accessibilityRole="text" style={ui.subtitle}>
      {`${EXTERNAL_CHANNEL_BADGE}. ${EXTERNAL_CHANNEL_NOTICE}`}
    </Text>
  );
}

const day = (iso: string) => new Date(iso).toLocaleDateString();

export default function ExternalGuests({
  company,
  conversationId,
  onChanged,
  fullHistoryAllowed = false,
}: {
  company: string;
  conversationId: string;
  fullHistoryAllowed?: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const base = `/companies/${encodeURIComponent(company)}`;
  const [list, setList] = useState<ExternalGuestList | null>(null);
  const [name, setName] = useState("");
  const [organization, setOrganization] = useState("");
  const [includePast, setIncludePast] = useState(false);
  const [days, setDays] = useState(30);
  const [issued, setIssued] = useState<IssuedExternalInvitation | null>(null);
  const [confirming, setConfirming] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // A 404 means external sharing is off for this company: show nothing.
  const load = useCallback(async () => {
    try {
      const next = parseExternalGuests(await client.request<unknown>(base + externalGuestsPath(conversationId)));
      if (!next.canInvite) setIncludePast(false);
      setList(next);
    } catch (e) {
      setList(null);
      if ((e as { status?: unknown }).status !== 404) setError("External guests could not be loaded. Retry.");
    }
  }, [base, conversationId]);
  useEffect(() => {
    let current = true;
    void Promise.resolve().then(() => { if (current) void load(); });
    return () => { current = false; };
  }, [load]);

  async function act(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await run();
      await load();
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (includePast && !fullHistoryAllowed) setIncludePast(false);
  if (!list) return error ? <Text accessibilityRole="alert" style={ui.subtitle}>{error}</Text> : null;
  if (!list.canManage && !list.guests.length) return null;
  const invite = () => {
    const problem = externalInviteProblem(name, organization);
    if (problem) {
      setError(problem);
      return;
    }
    void act(async () => {
      const out = parseIssuedInvitation(
        await client.request<unknown>(base + externalGuestsPath(conversationId), "POST", {
          name: name.trim(),
          organization: organization.trim(),
          expiresInDays: days,
          history: fullHistoryAllowed && includePast ? "full" : "from_acceptance",
        }),
      );
      if (!out) throw Error("The invitation could not be read. Retry.");
      setIssued(out);
      setIncludePast(false);
      setName("");
      setOrganization("");
    });
  };
  return (
    <Box style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={ui.name}>
        People outside the company
      </Text>
      <Text style={ui.subtitle}>
        An external guest reads and posts in this channel only, and is not a company member.
      </Text>
      {!!error && (
        <Text accessibilityRole="alert" style={ui.subtitle}>
          {error}
        </Text>
      )}
      {list.guests.map((g) => (
        <Box key={g.id} style={{ gap: 4 }}>
          <Text style={ui.name}>{`${g.name} · ${externalBadge(g)}`}</Text>
          <Text style={ui.subtitle}>
            {g.history === "full" && "Reads earlier messages · "}
            {externalGuestStateText(g) + (g.state === "ended" ? "" : ` · Access until ${day(g.expiresAt)}`)}
          </Text>
          {list.canManage && g.state !== "ended" && confirming !== g.id && (
            <Action title={`End access of ${g.name}`} quiet busy={busy} onPress={() => setConfirming(g.id)} />
          )}
          {confirming === g.id && (
            <>
              <Text accessibilityRole="alert" style={ui.subtitle}>
                Access stops at once and cannot be restored. Messages and files already posted stay.
              </Text>
              <Action
                title="End access now"
                busy={busy}
                onPress={() => {
                  setConfirming("");
                  void act(async () => {
                    await client.request(base + externalRevokePath(conversationId, g.id), "POST", {});
                    setIssued((i) => (i?.guest.id === g.id ? null : i));
                  });
                }}
              />
              <Action title="Keep access" quiet onPress={() => setConfirming("")} />
            </>
          )}
        </Box>
      ))}
      {issued && (
        <Box style={{ gap: 4 }}>
          <Text accessibilityLiveRegion="polite" style={ui.subtitle}>
            {`Give this link to ${issued.guest.name} yourself. It is shown only once and opens nothing until they accept.`}
          </Text>
          <Text selectable style={ui.body}>
            {issued.url}
          </Text>
          <Action title="Share link" onPress={() => void Share.share({ message: issued.url })} />
        </Box>
      )}
      {list.canInvite && (
        <Box style={{ gap: 8 }}>
          <TextInput
            accessibilityLabel="Name of the external guest"
            placeholder="Name"
            value={name}
            maxLength={60}
            onChangeText={setName}
            style={ui.input}
          />
          <TextInput
            accessibilityLabel="Organization of the external guest"
            placeholder="Organization"
            value={organization}
            maxLength={80}
            onChangeText={setOrganization}
            style={ui.input}
          />
          <Box style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {EXTERNAL_DAY_CHOICES.filter((d) => d <= list.maxDays).map((d) => (
              <Action
                key={d}
                selected={d === days}
                title={`${d} ${d === 1 ? "day" : "days"}`}
                accessibilityLabel={`Access lasts ${d} ${d === 1 ? "day" : "days"}`}
                onPress={() => setDays(d)}
              />
            ))}
          </Box>
          <Text style={ui.subtitle}>
            {fullHistoryAllowed && includePast
              ? "This guest will also see earlier messages in this channel."
              : "The guest reads only messages posted after accepting."}
          </Text>
          {fullHistoryAllowed && (
            <Action title="Include earlier messages" selected={includePast} disabled={busy}
              onPress={() => setIncludePast(value => !value)} />
          )}
          <Action primary title="Create invitation link" busy={busy} onPress={invite} />
        </Box>
      )}
    </Box>
  );
}
