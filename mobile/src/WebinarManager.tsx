import { useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { AdminError, AdminField, useAdminAction } from "./AdminControls";
import { client } from "./client";
import { confirmAction } from "./confirmAction";
import { space } from "./mobileTheme";
import type { WebinarRegistration, WebinarState } from "../../shared/communication/stage";

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (date: Date) => [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
const timeOf = (date: Date) => pad(date.getHours()) + ":" + pad(date.getMinutes());

export function WebinarManager({ state, path, onChanged, userId, nameOf, inCall }: {
  state: WebinarState; path: string; onChanged: () => Promise<void>; userId: string;
  nameOf: (id: string) => string; inCall: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [registrations, setRegistrations] = useState<WebinarRegistration[]>();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(() => dayOf(new Date(Date.now() + 86400000)));
  const [time, setTime] = useState("10:00");
  const { busy, error, run } = useAdminAction();
  const webinar = state.webinar;
  const open = webinar?.state === "open";
  if (!state.canManage || (inCall && !webinar)) return null;
  const start = new Date(date + "T" + time + ":00");
  const valid = Number.isFinite(start.getTime()) && dayOf(start) === date && timeOf(start) === time;
  function schedule() {
    void run(async current => {
      if (!valid || !title.trim()) return;
      await client.request(path, "POST", { title: title.trim(), startsAt: start.toISOString() });
      if (current()) await onChanged();
    });
  }
  function update(next?: "cancelled" | "closed") {
    if (!webinar || !open) return;
    void run(async current => {
      if (next) {
        const label = next === "closed" ? "Close webinar" : "Cancel webinar";
        const ok = await confirmAction({ title: label + "?", description: webinar.title + " will stop accepting registrations and questions.", confirmLabel: label });
        if (!ok || !current()) return;
      }
      await client.request(path, "PATCH", { expectedWebinarId: webinar.id, expectedVersion: webinar.version,
        ...(next ? { state: next } : { questionsOpen: !webinar.questionsOpen }) });
      if (current()) await onChanged();
    });
  }
  function toggleList() {
    if (registrations) return setRegistrations(undefined);
    void run(async current => {
      const data = await client.request<{ registrations: WebinarRegistration[] }>(path + "/registrations");
      if (current()) setRegistrations(data.registrations ?? []);
    });
  }
  return <Box style={{ gap: space.sm }}>
    <Action title={webinar ? "Manage webinar" : "Plan a webinar"} expanded={expanded} disabled={busy}
      onPress={() => { setExpanded(!expanded); setRegistrations(undefined); }} />
    {expanded && <>
      {webinar && <>
        <Action title={"Registrations (" + state.registrations + " of " + state.audienceCap + ")"} disabled={busy}
          expanded={!!registrations} onPress={toggleList} />
        {registrations?.map(row => <Box key={row.userId}>
          <Text style={ui.name}>{row.userId === userId ? "You" : nameOf(row.userId) || "Someone"}</Text>
          {!!row.note && <Text style={ui.subtitle}>{row.note}</Text>}
        </Box>)}
        {registrations?.length === 0 && <Text style={ui.subtitle}>Nobody has registered yet.</Text>}
        {open && <>
          <Action title={webinar.questionsOpen ? "Stop new questions" : "Allow questions"} disabled={busy} onPress={() => update()} />
          <Action title="Close webinar" disabled={busy} onPress={() => update("closed")} />
          <Action title="Cancel webinar" disabled={busy} onPress={() => update("cancelled")} />
        </>}
      </>}
      {!open && !inCall && <>
        <AdminField label="Webinar title" value={title} onChange={setTitle} disabled={busy} />
        <AdminField label="Start date (YYYY-MM-DD)" value={date} onChange={setDate} disabled={busy} />
        <AdminField label="Local time (HH:mm)" value={time} onChange={setTime} disabled={busy} />
        <Text style={ui.subtitle}>{valid ? start.toLocaleString() + " · " + Intl.DateTimeFormat().resolvedOptions().timeZone : "Enter a valid local date and time."}</Text>
        {title.trim().length > 120 && <AdminError message="Use up to 120 characters." />}
        <Action title="Schedule webinar" primary disabled={busy || !valid || !title.trim() || title.trim().length > 120} onPress={schedule} />
      </>}
      <AdminError message={error} />
    </>}
  </Box>;
}
