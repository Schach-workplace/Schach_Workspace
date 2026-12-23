import { useEffect, useRef, useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { AdminError, AdminField, useAdminAction } from "./AdminControls";
import { client } from "./client";
import { confirmAction } from "./confirmAction";
import { isRefused, notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
import { space } from "./mobileTheme";
import { auditExportsPath, exportStateText, type AuditExport } from "../../shared/communication/policy";

function validDay(text: string) {
  return /^\d{4}-\d\d-\d\d$/.test(text) && Number.isFinite(Date.parse(text)) &&
    new Date(text).toISOString().slice(0, 10) === text;
}

export function AuditExports({ company, nameOf }: { company: string; nameOf?: (id: string) => string | undefined }) {
  const path = "/companies/" + encodeURIComponent(company) + auditExportsPath;
  const today = new Date().toISOString().slice(0, 10);
  const [purpose, setPurpose] = useState("");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [prefix, setPrefix] = useState("");
  // The dates and the prefix stay in the fields after a request was sent.
  const [last, setLast] = useState({ from, to, prefix });
  const sent = useUnsavedForm(!!purpose || from !== last.from || to !== last.to || prefix !== last.prefix);
  const [rows, setRows] = useState<AuditExport[]>();
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState("");
  const attempt = useRef<{ payload: string; retryKey: string } | null>(null);
  const { busy, error, run } = useAdminAction();
  function reload() {
    setRows(undefined);
    setLoadError("");
    setRevision(n => n + 1);
  }
  useEffect(() => {
    let alive = true;
    void client.request<{ exports: AuditExport[] }>(path).then(data => {
      if (alive) setRows(data.exports);
    }).catch(e => {
      if (!alive) return;
      if (isRefused(e)) setRows(undefined);
      setLoadError(isRefused(e) ? notAvailableText : "Could not load audit requests. Check access and reload.");
    });
    return () => { alive = false; };
  }, [path, revision]);
  const problem = !validDay(from) || !validDay(to) || from > today || to < from || Date.parse(to) - Date.parse(from) >= 366 * 86400000
    ? "Use real dates in YYYY-MM-DD order, starting by today, up to 366 days."
    : prefix.trim() && !/^[a-z][a-z0-9_]{0,59}$/.test(prefix.trim()) ? "Use a lowercase action prefix up to 60 characters."
    : purpose.trim().length > 500 ? "Use a purpose up to 500 characters." : "";
  function submit() {
    void run(async current => {
      if (problem || !purpose.trim()) return;
      const body = { scope: "connect_audit", from, to, actionPrefix: prefix.trim(), purpose: purpose.trim() };
      const payload = JSON.stringify(body);
      if (attempt.current?.payload !== payload) {
        const { randomUUID } = await import("expo-crypto");
        if (!current()) return;
        attempt.current = { payload, retryKey: randomUUID() };
      }
      await client.request(path, "POST", { ...body, retryKey: attempt.current.retryKey });
      if (!current()) return;
      attempt.current = null;
      setPurpose("");
      setLast({ from, to, prefix });
      sent();
      reload();
    });
  }
  function action(row: AuditExport, verb: "approve" | "reject" | "cancel" | "download", label: string) {
    void run(async current => {
      const ok = await confirmAction({ title: label + "?", confirmLabel: label,
        description: row.purpose + (verb === "download" ? " This uses one download. Share only with authorized recipients." :
          verb === "approve" ? " The requester will be able to download the redacted audit log." : "") });
      if (!ok || !current()) return;
      if (verb === "download") {
        const [sharing, { shareDocument }] = await Promise.all([import("expo-sharing"), import("./shareDocument")]);
        if (!current()) return;
        if (!(await sharing.isAvailableAsync())) throw Error("Sharing is unavailable on this device.");
        if (!current()) return;
        try {
          const bytes = await client.requestAuditCsv(company, row.id);
          if (current()) await shareDocument("connect-audit.csv", bytes, current, {
            mimeType: "text/csv", UTI: "public.comma-separated-values-text", dialogTitle: "Share redacted audit log",
          });
        } finally {
          if (current()) reload();
        }
      } else {
        await client.request(path + "/" + encodeURIComponent(row.id) + "/" + verb, "POST", {});
        if (current()) reload();
      }
    });
  }
  return <Box style={{ gap: space.sm }}>
    <Text style={ui.subtitle}>Another administrator must approve each request. Only the requester can download the redacted CSV. Dates include both days in UTC.</Text>
    <AdminField label="From (YYYY-MM-DD)" value={from} onChange={setFrom} disabled={busy} />
    <AdminField label="Through (YYYY-MM-DD)" value={to} onChange={setTo} disabled={busy} />
    <AdminField label="Action prefix (optional)" value={prefix} onChange={setPrefix} disabled={busy} />
    <AdminField label="Export purpose" value={purpose} onChange={setPurpose} disabled={busy} multiline />
    <AdminError message={problem || error || loadError} />
    <Action primary title="Request audit export" disabled={busy || !!problem || !purpose.trim() || !rows} onPress={submit} />
    <Action title="Reload requests" disabled={busy} onPress={reload} />
    {rows?.length === 0 && <Text style={ui.subtitle}>No requests yet.</Text>}
    {rows?.map(row => <Box key={row.id} style={{ gap: space.xs }}>
      <Text style={ui.name}>{row.purpose}</Text>
      <Text style={ui.subtitle}>{exportStateText[row.state]} · {nameOf?.(row.requestedBy) ?? "Administrator"}</Text>
      <Text style={ui.subtitle}>{new Date(row.from).toLocaleString()} to {new Date(row.to).toLocaleString()} · {row.actionPrefix || "All actions"}</Text>
      {row.state === "pending" && <Text style={ui.subtitle}>Decide by {new Date(row.decideBy).toLocaleString()}</Text>}
      {row.state === "approved" && <Text style={ui.subtitle}>{row.downloads} of {row.maxDownloads} downloads{row.expiresAt && " · Expires " + new Date(row.expiresAt).toLocaleString()}</Text>}
      {row.canDecide && <>
        <Action title="Approve export" disabled={busy} onPress={() => action(row, "approve", "Approve export")} />
        <Action title="Reject export" disabled={busy} onPress={() => action(row, "reject", "Reject export")} />
      </>}
      {row.canCancel && <Action title="Cancel request" disabled={busy} onPress={() => action(row, "cancel", "Cancel request")} />}
      {row.canDownload && <Action title="Share CSV" disabled={busy} onPress={() => action(row, "download", "Share CSV")} />}
    </Box>)}
  </Box>;
}
