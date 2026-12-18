import { useEffect, useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";

/**
 * T002.04 / T017.03: each person decides whether to share read receipts.
 * Turning it off also hides other people's receipts (reciprocal). The
 * choice applies to every DM and small group in this company.
 */
export default function ReceiptSettings({
  company,
  limited,
  onChange,
}: {
  company: string;
  /** True in a group too large for seen-by: explain why none show here. */
  limited?: boolean;
  onChange?: () => void;
}) {
  const path = `/companies/${company}/connect/v2/receipts/preference`;
  const [share, setShare] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    client
      .requestReceipt<{ shareReceipts?: unknown }>(path)
      .then((v) => {
        if (current) setShare(typeof v?.shareReceipts === "boolean" ? v.shareReceipts : null);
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
      const v = await client.requestReceipt<{ shareReceipts: boolean }>(path, "PATCH", {
        shareReceipts: next,
      });
      setShare(v.shareReceipts);
      onChange?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Box>
      <Text accessibilityRole="header" style={ui.name}>
        Read receipts
      </Text>
      <Text style={ui.subtitle}>
        {share
          ? "On: people in direct messages and groups of up to 8 can see when you have read their messages."
          : "Off: others cannot see when you read their messages, and you do not see their read receipts."}
        {limited ? " This conversation is too large to show read receipts." : ""}
      </Text>
      <Action
        title={share ? "Stop sharing read receipts" : "Share read receipts"}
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
