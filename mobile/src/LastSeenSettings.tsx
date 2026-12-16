import { useEffect, useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";

/** The loaded choice, or why there is none yet. */
type Loaded = boolean | "loading" | "missing" | "failed";

const notFound = (e: unknown) => (e as { status?: unknown } | null)?.status === 404;

/**
 * T025.04: each person decides whether to share when they were last online.
 * Off by default. Reciprocal like read receipts: only people who share their
 * own see anyone else's. The choice applies to the whole company; online,
 * away and offline are shown either way. A server without the preference
 * (404) does not offer it; any other failed read shows an error and a retry.
 */
export default function LastSeenSettings({ company }: { company: string }) {
  const path = `/companies/${company}/connect/v2/presence/preference`;
  const [share, setShare] = useState<Loaded>("loading");
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    client
      .request<{ shareLastSeen?: unknown }>(path)
      .then((v) => {
        if (current) setShare(typeof v?.shareLastSeen === "boolean" ? v.shareLastSeen : "missing");
      })
      .catch((e: unknown) => {
        if (current) setShare(notFound(e) ? "missing" : "failed");
      });
    return () => {
      current = false;
    };
  }, [path, attempt]);
  if (share === "loading" || share === "missing") return null;
  if (share === "failed") {
    return (
      <Box>
        <Text accessibilityRole="header" style={ui.name}>
          Last seen
        </Text>
        <Text accessibilityRole="alert" style={ui.subtitle}>
          Your last-seen setting could not be loaded.
        </Text>
        <Action
          title="Try again"
          onPress={() => {
            setShare("loading");
            setAttempt((n) => n + 1);
          }}
        />
      </Box>
    );
  }
  async function change(next: boolean) {
    setSaving(true);
    setError("");
    try {
      const v = await client.request<{ shareLastSeen: boolean }>(path, "PATCH", { shareLastSeen: next });
      setShare(v.shareLastSeen);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Box>
      <Text accessibilityRole="header" style={ui.name}>
        Last seen
      </Text>
      <Text style={ui.subtitle}>
        {share
          ? "On: while you are offline, people in this company who also share theirs can see when you were last online, to the minute."
          : "Off: nobody sees when you were last online, and you do not see when others were. Online, away and offline still show."}
      </Text>
      <Action
        title={share ? "Stop sharing last seen" : "Share last seen"}
        busy={saving}
        onPress={() => void change(!share)}
      />
      {!!error && (
        <Text accessibilityRole="alert" style={ui.subtitle}>
          {error}
        </Text>
      )}
    </Box>
  );
}
