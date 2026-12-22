import { useEffect, useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { AdminChoice, AdminError, AdminField, useAdminAction } from "./AdminControls";
import { AuditExports } from "./AuditExports";
import { client } from "./client";
import { confirmAction } from "./confirmAction";
import { RetentionEditor, reviewRetention } from "./RetentionEditor";
import { space } from "./mobileTheme";
import {
  editorChoices, editorLabel, holdScopeText, policyPath, ruleText, RETENTION_FIELDS,
  type ConnectPolicy, type RetentionHold,
} from "../../shared/communication/policy";

const areas = [
  { value: "retention", field: "retentionEditor", label: "Retention" },
  { value: "guests", field: "guestEditor", label: "Meeting guests" },
  { value: "holds", field: "holdEditor", label: "Retention holds" },
  { value: "exports", field: "exportEditor", label: "Audit exports" },
] as const;
const tabs = [...areas.slice(0, 3), { value: "editors", label: "Who can edit" }] as const;

export function ConnectPolicySheet({ company, nameOf, onClose }: { company: string; nameOf?: (id: string) => string | undefined; onClose: () => void }) {
  const path = "/companies/" + encodeURIComponent(company) + policyPath;
  const [policy, setPolicy] = useState<ConnectPolicy>();
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<typeof tabs[number]["value"]>("retention");
  const { busy, error, setError, run } = useAdminAction();
  function reload() {
    setPolicy(undefined);
    setLoading(true);
    setError("");
    setVersion(n => n + 1);
  }
  useEffect(() => {
    let alive = true;
    void client.request<ConnectPolicy>(path).then(value => {
      if (alive) setPolicy(value);
    }).catch(() => { if (alive) setError("Could not load company policy. Check your access and retry."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [path, version, setError]);

  function patch(change: object, description: string) {
    if (!policy) return;
    void run(async current => {
      const ok = await confirmAction({ title: "Update company policy?", description, confirmLabel: "Save changes" });
      if (!ok || !current()) return;
      const next = await client.request<ConnectPolicy>(path, "PATCH", { expectedVersion: policy.version, ...change });
      if (current()) setPolicy(next);
    });
  }
  return <Sheet title="Connect policy" busy={busy} onClose={onClose}>
    {loading && <Text style={ui.subtitle}>Loading company policy…</Text>}
    {policy && <>
      <AdminChoice label="Company settings" value={tab} onChange={setTab} disabled={busy} options={policy.can.exports ? [...tabs, areas[3]] : tabs} />
      {tab === "retention" && <>
        {RETENTION_FIELDS.map(({ kind, label }) => <Text key={kind} style={ui.name}>{label} · {ruleText(policy.retention[kind])}</Text>)}
        {policy.can.retention && <RetentionEditor key={policy.version} path={path} view={policy} onSaved={setPolicy} />}
        <Text style={ui.name}>Removed in the last 30 days</Text>
        {policy.removedLast30Days.map(row => <Text key={row.kind} style={ui.subtitle}>{row.label} · {row.count}</Text>)}
        {!policy.removedLast30Days.length && <Text style={ui.subtitle}>Nothing removed.</Text>}
        {!!policy.rooms.length && <Text style={ui.name}>Conversation overrides</Text>}
        {policy.rooms.map(room => <Box key={room.conversationId}>
          <Text style={ui.name}>{room.title}</Text>
          {RETENTION_FIELDS.map(({ kind, label }) => <Text key={kind} style={ui.subtitle}>{label} · {ruleText(room.retention[kind])}</Text>)}
        </Box>)}
        {!!policy.hiddenRooms && <Text style={ui.subtitle}>{policy.hiddenRooms} private conversations are hidden.</Text>}
        {policy.moreRooms && <Text style={ui.subtitle}>Additional conversations have individual settings.</Text>}
      </>}
      {tab === "guests" && <>
        <Text style={ui.name}>{policy.guests.allowed ? "Guests allowed" : "Guests disabled"}</Text>
        <Text style={ui.subtitle}>Guests can join scheduled meetings after a host admits them. Stricter limits also apply to existing links.</Text>
        {policy.can.guests && <Action title={policy.guests.allowed ? "Disable guests" : "Allow guests"} disabled={busy}
          onPress={() => patch({ guestsAllowed: !policy.guests.allowed },
            policy.guests.allowed ? "Disable meeting guest access for this company." : "Allow hosts to admit meeting guests.")} />}
        {([
          ["Guest link lifetime", "guestLinkMaxMinutes", policy.guests.linkMaxMinutes, [60,1440,10080,43200], ["1 hour","1 day","7 days","30 days"], "minutes"],
          ["Guests per link", "guestLinkMaxUses", policy.guests.linkMaxUses, [1,5,10,25], ["1 guest","5 guests","10 guests","25 guests"], "guests"],
        ] as const).map(([label, field, value, choices, labels, unit]) => {
          const options = choices.map((n, i) => ({ value: String(n), label: labels[i] as string }));
          options.push({ value: "", label: unit === "guests" ? "50 guests" : "Default lifetime" });
          if (value && !options.some(o => o.value === String(value))) options.push({ value: String(value), label: value + " " + unit });
          return <AdminChoice key={field} label={label} value={String(value ?? "")} options={options}
            disabled={busy || !policy.can.guests || !policy.guests.allowed} onChange={v => {
              if (v !== String(value ?? "")) patch({ [field]: v ? Number(v) : null }, label + " · " + options.find(o => o.value === v)?.label);
            }} />;
        })}
      </>}
      {tab === "editors" && areas.map(({ label, field, value }) => {
        const role = policy.editors[value];
        const choices = editorChoices(policy.role, role);
        return choices.length > 1 && policy.can[value]
          ? <AdminChoice key={field} label={label + " editors"} value={role} disabled={busy}
              options={choices.map(r => ({ value: r, label: editorLabel[r] }))}
              onChange={r => { if (role !== r) patch({ [field]: r }, label + " · " + editorLabel[r]); }} />
          : <Text key={field} style={ui.subtitle}>{label} · {editorLabel[role]}</Text>;
      })}
      {tab === "exports" && policy.can.exports && <AuditExports company={company} nameOf={nameOf} />}
      {tab === "holds" && <Holds path={path} policy={policy} saved={reload} />}
    </>}
    <AdminError message={error} />
    {!loading && <Action variant="tertiary" title="Reload policy" disabled={busy} onPress={reload} />}
  </Sheet>;
}

function Holds({ path, policy, saved }: { path: string; policy: ConnectPolicy; saved: () => void }) {
  const [reason, setReason] = useState("");
  const [kind, setKind] = useState("");
  const [includeFiles, setIncludeFiles] = useState(true);
  const { busy, error, run } = useAdminAction();
  function identify(hold: RetentionHold) {
    return hold.label + " · " + holdScopeText(hold) + " · " + new Date(hold.placedAt).toLocaleString() + " · Reference " + hold.id;
  }
  function release(hold: RetentionHold) {
    void run(async current => {
      const url = path + "/holds/" + encodeURIComponent(hold.id) + "/release";
      const confirmation = await reviewRetention(url, {}, current, identify(hold));
      if (!confirmation || !current()) return;
      await client.request(url, "POST", { confirmation });
      if (current()) saved();
    });
  }
  const options = [{ value: "", label: "Everything" }, ...policy.kinds.map(k => ({ label: k.label, value: k.kind }))];
  function place() {
    void run(async current => {
      const ok = await confirmAction({ title: "Pause automatic deletion?",
        description: "For the whole company · " + options.find(o => o.value === kind)?.label +
          (kind === "messages" && includeFiles ? " and files (two holds)" : "") + " · " + reason.trim(),
        confirmLabel: "Place hold" });
      if (!ok || !current()) return;
      await client.request(path + "/holds", "POST", { kind, reason: reason.trim(), ...(kind === "messages" ? { includeFiles } : {}) });
      if (current()) saved();
    });
  }
  return <Box style={{ gap: space.sm }}>
    <Text style={ui.subtitle}>A hold pauses automatic deletion without granting access to the content.</Text>
    {!policy.holds.length && <Text style={ui.name}>No active holds</Text>}
    {policy.holds.map(hold => <Box key={hold.id}>
      <Text style={ui.name}>{identify(hold)}</Text>
      {!hold.hidden && <Text style={ui.subtitle}>{hold.reason}</Text>}
      {policy.can.holds && <Action title="Release hold" accessibilityLabel={"Release hold · " + identify(hold)} disabled={busy} onPress={() => release(hold)} />}
    </Box>)}
    {policy.can.holds && <>
      <AdminChoice label="Keep for the whole company" value={kind} onChange={setKind} options={options} disabled={busy} />
      {kind === "messages" && <>
        <Action title="Keep attached files" selected={includeFiles} disabled={busy} onPress={() => setIncludeFiles(!includeFiles)} />
        {includeFiles && <Text style={ui.subtitle}>Messages and files have separate holds. Review and release each one individually.</Text>}
      </>}
      <AdminField label="Reason for hold" value={reason} onChange={setReason} multiline disabled={busy} />
      <Action title="Place hold" primary disabled={busy || !reason.trim() || reason.trim().length > 500} onPress={place} />
    </>}
    <AdminError message={error} />
  </Box>;
}
