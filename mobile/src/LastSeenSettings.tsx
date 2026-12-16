import { useEffect, useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";

/**
 * T025.04: each person decides whether to share when they were last online.
 * Off by default. Reciprocal like read receipts: only people who share their
 * own see anyone else's. The choice applies to the whole company; online,
 * away and offline are shown either way.
 */
export default function LastSeenSettings({ company }: { company: string }) {
  const path = `/companies/${company}/connect/v2/presence/preference`;
  const [share, setShare] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    client
      .request<{ shareLastSeen?: unknown }>(path)
      .then((v) => {
        if (current) setShare(typeof v?.shareLastSeen === "boolean" ? v.shareLastSeen : null);
      })
      .catch(() => {
        // Older servers have no preference: the setting is not offered.
        if (current) setShare(null);
      });
    return () => {
      current = false;
    };
  }, [path]);
  if (share === null) return null;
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
