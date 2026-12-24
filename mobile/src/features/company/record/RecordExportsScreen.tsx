// No drawing: follows ExpNew and ExpDetail
// M11-T07.2: ask for a file of the activity record, and decide about the requests of others. Nobody approves the own one.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { AuditExport, AuditExportState } from "../../../../../shared/communication/policy";
import { canAdmin } from "../../../taskCollaboration";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { DateChoice } from "../../../ui/DateChoice";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { dayLabel } from "../../../ui/MonthGrid";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import type { StatusName } from "../../../ui/StatusBox";
import { StatusWord } from "../../../ui/StatusWord";
import { timeLabel } from "../../../ui/TimeField";
import { border, color, space, text } from "../../../ui/theme";
import { companyDate, deadlineLocalTime } from "../../../workDates";
import { isOffline, PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { deadlineText } from "../../tasks/taskDetailWords";
import { MOST_PURPOSE, useRecordExports, type Decision } from "./useRecordExports";

const STATUS: Readonly<Record<AuditExportState, StatusName>> = {
  pending: "waiting",
  approved: "approved",
  rejected: "refused",
  cancelled: "cancelled",
  expired: "expired",
};

type Asked = { row: AuditExport; what: Decision | "share"; open: boolean };
type AskWords = { title: string; detail: string; confirm: string; busy: string; done: string };

function wordsFor({ row, what }: Asked): AskWords {
  switch (what) {
    case "approve":
      return {
        title: "Approve this request?",
        detail: "The person who asked can then share the file. Private messages are not in it.",
        confirm: "Approve",
        busy: "Approving…",
        done: "Request approved",
      };
    case "reject":
      return {
        title: "Reject this request?",
        detail: "The person who asked gets no file.",
        confirm: "Reject",
        busy: "Rejecting…",
        done: "Request rejected",
      };
    case "cancel":
      return {
        title: "Cancel this request?",
        detail: "You can ask again later.",
        confirm: "Cancel request",
        busy: "Cancelling…",
        done: "Request cancelled",
      };
    case "share":
      return {
        title: "Share this file?",
        detail: `This uses 1 of ${Math.max(row.maxDownloads - row.downloads, 1)} downloads that are left. Give the file only to people who may read it.`,
        confirm: "Share file",
        busy: "Loading the file…",
        done: "",
      };
  }
}

export function RecordExportsScreen() {
  const w = useWorkspace();
  const { company, work } = w;
  const { strip } = useConnection();
  const say = useMessage();
  const [leads, setLeads] = useState<boolean | null>(null);
  if (work && leads !== canAdmin(work)) setLeads(canAdmin(work));
  const record = useRecordExports(company, !!leads, w.foreground && !!work);
  const { fields, problems, refused, unsure, rows, state } = record;
  const [tried, setTried] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [now] = useState(() => new Date());
  const today = companyDate(new Date(), "UTC");
  const zone = work?.company.timezone || "Asia/Kolkata";
  const moment = (at: string) => deadlineText({ deadlineMode: "timed", dueAt: at }, zone, now);
  // The server counts days in UTC. People read when such a day starts on their own clock
  const dayStart = timeLabel(deadlineLocalTime(`${today}T00:00:00Z`, zone));
  const missing = problems.dates ?? problems.prefix ?? problems.purpose;

  async function ask() {
    setTried(true);
    if (!unsure && missing) return;
    if (await record.ask()) {
      setTried(false);
      say({ kind: "done", title: "Request sent", detail: "A second administrator must agree." });
    }
  }

  const words = asked ? wordsFor(asked) : null;
  function close() {
    record.clearError();
    setAsked((old) => (old ? { ...old, open: false } : null));
  }
  async function confirm() {
    if (!asked || !words) return;
    const done = asked.what === "share" ? await record.share(asked.row) : await record.decide(asked.row, asked.what);
    if (!done) return;
    close();
    if (words.done) say({ kind: "done", title: words.done });
  }

  function body() {
    if (leads === null) return <Loading label="Checking your access" />;
    if (!leads || state === "denied")
      return (
        <ScreenState
          icon={icons.lock}
          title="You cannot open the activity record"
          detail="Ask the founder when you need this file."
        />
      );
    return (
      <>
        <View style={styles.form}>
          <Text style={styles.quiet}>
            {`A second administrator must agree. Private messages are never in the file. A day in the file starts at ${dayStart}.`}
          </Text>
          {unsure ? (
            <Notice
              kind="red"
              icon={icons.lock}
              text="We do not know yet if it was sent. Send it again. It is never sent twice."
              action={{ label: "Change it", onPress: record.changeIt }}
            />
          ) : record.error && !asked?.open ? (
            <Notice kind="red" text={record.error} />
          ) : null}
          <View pointerEvents={unsure || record.busy ? "none" : "auto"} style={styles.fields}>
            <DateChoice
              label="From"
              required
              days="back"
              sheetTitle="Pick the first day"
              timeZone="UTC"
              max={today}
              value={fields.from}
              onChange={(from) => record.set({ from })}
            />
            <DateChoice
              label="To"
              required
              days="back"
              sheetTitle="Pick the last day"
              timeZone="UTC"
              min={fields.from}
              max={today}
              value={fields.to}
              error={refused.dates ?? problems.dates}
              onChange={(to) => record.set({ to })}
            />
            <Field
              label="Kind of action"
              help="Leave it empty for everything."
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={60}
              value={fields.prefix}
              onChangeText={(prefix) => record.set({ prefix })}
              editable={!unsure}
              error={problems.prefix}
              testID="record-prefix"
            />
            <Field
              label="Purpose"
              required
              multiline
              maxLength={MOST_PURPOSE}
              value={fields.purpose}
              onChangeText={(purpose) => record.set({ purpose })}
              editable={!unsure}
              error={tried ? problems.purpose : undefined}
              testID="record-purpose"
            />
          </View>
        </View>

        <SectionTitle title="Requests" />
        {state === "failed" ? (
          <View style={styles.around}>
            <Notice
              kind="red"
              text="The requests did not load."
              action={{ label: "Try again", onPress: record.reload }}
            />
          </View>
        ) : null}
        {rows?.length ? (
          <View style={styles.list}>
            {rows.map((row) => (
              <OneRequest
                key={row.id}
                row={row}
                person={work?.people.find(({ id }) => id === row.requestedBy)?.name ?? "An administrator"}
                moment={moment}
                onAsk={(what) => {
                  record.clearError();
                  setAsked({ row, what, open: true });
                }}
              />
            ))}
          </View>
        ) : rows ? (
          <Text style={[styles.quiet, styles.around]}>No requests yet</Text>
        ) : state === "loading" ? (
          <Loading label="Loading the requests" />
        ) : null}
      </>
    );
  }

  return (
    <PageFrame
      page="/company/activity-record"
      title="Activity record"
      offlineTitle="The activity record needs internet"
      testID="activity-record"
      strip={
        leads && state !== "denied" ? (
          <ActionStrip
            aboveTabs
            note={
              isOffline(strip)
                ? "No internet"
                : unsure
                  ? "No answer yet"
                  : problems.dates || problems.prefix
                    ? "Something is not right"
                    : problems.purpose
                      ? "The purpose is missing"
                      : "Ready to send"
            }
            noteIcon={icons.record}
          >
            <Button
              kind="primary"
              label={unsure ? "Send again" : "Ask for the file"}
              icon={unsure ? icons.retry : icons.send}
              busy={record.busy && !asked?.open}
              busyLabel="Sending…"
              testID="record-ask"
              onPress={() => void ask()}
            />
          </ActionStrip>
        ) : undefined
      }
    >
      {body()}
      {asked && words ? (
        <ConfirmSheet
          open={asked.open && w.foreground}
          title={words.title}
          detail={words.detail}
          confirmLabel={words.confirm}
          confirmIcon={
            asked.what === "approve" ? icons.check : asked.what === "share" ? icons.share : icons.close
          }
          danger={asked.what === "reject" || asked.what === "cancel"}
          busy={record.busy}
          busyLabel={words.busy}
          error={record.error || undefined}
          onConfirm={() => void confirm()}
          onClose={close}
        >
          <Text style={styles.purpose}>{asked.row.purpose}</Text>
        </ConfirmSheet>
      ) : null}
    </PageFrame>
  );
}

type OneRequestProps = {
  row: AuditExport;
  person: string;
  moment: (at: string) => string;
  onAsk: (what: Asked["what"]) => void;
};

/** The server sends the moment after the last day. */
const lastDay = (to: string) => companyDate(new Date(Date.parse(to) - 1), "UTC");

function OneRequest({ row, person, moment, onAsk }: OneRequestProps) {
  const first = companyDate(new Date(row.from), "UTC");
  const last = lastDay(row.to);
  const days = first === last ? dayLabel(first) : `${dayLabel(first)} to ${dayLabel(last)}`;
  const more =
    row.state === "pending"
      ? `A second administrator must agree by ${moment(row.decideBy)}`
      : row.state === "approved"
        ? [
            `${row.downloads} of ${row.maxDownloads} downloads used`,
            row.expiresAt ? `works until ${moment(row.expiresAt)}` : "",
          ]
            .filter(Boolean)
            .join(", ")
        : "";
  return (
    <View testID="record-request" style={styles.row}>
      <Text style={styles.purpose}>{row.purpose}</Text>
      <StatusWord of={STATUS[row.state]} withIcon />
      <Text style={styles.meta}>{`${days}, ${row.actionPrefix || "everything"}`}</Text>
      <Text style={styles.meta}>{`Asked by ${person}, ${moment(row.requestedAt)}`}</Text>
      {more ? <Text style={styles.meta}>{more}</Text> : null}
      {row.canDecide || row.canCancel || row.canDownload ? (
        <View style={styles.actions}>
          {row.canDecide ? (
            <>
              <Button
                label="Reject"
                spokenLabel={`Reject, ${row.purpose}`}
                icon={icons.close}
                testID="record-reject"
                onPress={() => onAsk("reject")}
              />
              <Button
                kind="dark"
                label="Approve"
                spokenLabel={`Approve, ${row.purpose}`}
                icon={icons.check}
                testID="record-approve"
                onPress={() => onAsk("approve")}
              />
            </>
          ) : null}
          {row.canCancel ? (
            <Button
              label="Cancel"
              spokenLabel={`Cancel, ${row.purpose}`}
              icon={icons.close}
              testID="record-cancel"
              onPress={() => onAsk("cancel")}
            />
          ) : null}
          {row.canDownload ? (
            <Button
              kind="dark"
              label="Share file"
              spokenLabel={`Share file, ${row.purpose}`}
              icon={icons.share}
              testID="record-share"
              onPress={() => onAsk("share")}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { padding: space.lg, gap: space.lg },
  fields: { gap: space.xl },
  around: { paddingHorizontal: space.lg, paddingVertical: space.md },
  quiet: { ...text.note, color: color.sub },
  list: { borderTopWidth: border.line, borderTopColor: color.line },
  row: {
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.xs,
    alignItems: "flex-start",
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  purpose: { ...text.rowTitle, color: color.ink },
  meta: { ...text.meta, color: color.sub },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.near, paddingTop: space.sm },
});
