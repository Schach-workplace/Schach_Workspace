import { useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { AdminError, AdminField, useAdminAction } from "./AdminControls";
import { client } from "./client";
import { confirmAction } from "./confirmAction";
import { space } from "./mobileTheme";
import {
  RETENTION_FIELDS, changedRetention, parseDays, effectText, releaseText,
  type RetentionEffect, type RetentionValues, type RoomRetention, type ConnectPolicy,
} from "../../shared/communication/policy";

export async function reviewRetention(path: string, change: object, current: () => boolean, release?: string) {
  const effect = await client.request<RetentionEffect>(path + "/preview", "POST", change);
  if (!current()) return;
  if (!effect?.confirmation || !Array.isArray(effect.impact) || !Number.isSafeInteger(effect.total) || effect.total < 0)
    throw Error("No deletion preview available. Refresh and try again.");
  const approved = await confirmAction({
    title: release ? "Release this hold?" : "Save retention changes?",
    description: release ? release + "\n\n" + releaseText(effect) : effectText(effect),
    confirmLabel: release ? "Release hold" : "Save changes",
  });
  if (approved && current()) return effect.confirmation;
}

export function RetentionEditor<T extends RoomRetention | ConnectPolicy>({ view, path, onSaved }: {
  view: T; path: string; onSaved: (next: T) => void;
}) {
  const [texts, setTexts] = useState<Record<string, string>>();
  const { busy, error, setError, run } = useAdminAction();
  const start = () => {
    setError("");
    setTexts(Object.fromEntries(RETENTION_FIELDS.map(({ field }) => [field, String(view.overrides[field] ?? "")])));
  };
  if (!texts) return <Action title="Edit retention" onPress={start} />;
  const next: RetentionValues = { ...view.overrides };
  let problem = "";
  for (const { field, kind, label } of RETENTION_FIELDS) {
    const parsed = parseDays(texts[field], view.limits[kind]);
    if (parsed.error && !problem) problem = label + ". " + parsed.error;
    next[field] = parsed.value;
  }
  const change = changedRetention(view.overrides, next);
  const submit = () => run(async current => {
    if (problem || !Object.keys(change).length) return;
    const confirmation = await reviewRetention(path, change, current);
    if (!confirmation || !current()) return;
    const updated = await client.request<T>(path, "PATCH", {
      ...change, expectedVersion: view.version, confirmation,
    });
    if (!current()) return;
    setTexts(undefined);
    onSaved(updated);
  });
  return <Box style={{ gap: space.sm }}>
    <Text style={ui.subtitle}>Leave a field blank to inherit the default. A file never outlives its message.</Text>
    {RETENTION_FIELDS.map(({ field, kind, label }) => <Box key={field}>
      <AdminField label={label + " (days)"} value={texts[field]} numeric disabled={busy}
        onChange={text => setTexts({ ...texts, [field]: text })} />
      <Text style={ui.subtitle}>Default {"companyDefault" in view ? view.companyDefault[kind].days : view.defaults[kind]} days · Maximum {view.limits[kind]}</Text>
    </Box>)}
    <AdminError message={problem || error} />
    <Action primary title="Review changes" busy={busy} disabled={!!problem || !Object.keys(change).length}
      onPress={() => void submit()} />
    <Action title="Cancel" disabled={busy} onPress={() => setTexts(undefined)} />
  </Box>;
}
