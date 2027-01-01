// No drawing: follows AIHistory. Reported content: the founder and the administrators decide about each report.
// A report about a person never reaches that person, also when it is an administrator. The server decides that.
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { client } from "../../client";
import { useExecutionRead } from "../../execution";
import { Button } from "../../ui/Button";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { FactRow } from "../../ui/FactRow";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { whenWords } from "../inbox/inboxModel";
import { notAvailableText } from "../shell/accessRule";
import { notSentMessage } from "../shell/keepForm";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { reasonWords } from "./report";

export type ContentReport = {
  id: string;
  kind: "message" | "person" | "ai_answer";
  reason: string;
  details: string;
  excerpt: string;
  state: "open" | "acted" | "dismissed";
  version: number;
  reporterName: string;
  targetUserId: string;
  targetName: string;
  messageRemoved: boolean;
  decidedByName: string;
  decidedAt: string | null;
  createdAt: string;
};
type ReportPage = { reports: ContentReport[]; next: string };
type Action = "remove_message" | "handled" | "dismiss";

/** "Message of Meera Joshi" */
export function reportTitle({ kind, targetName }: Pick<ContentReport, "kind" | "targetName">): string {
  if (kind === "ai_answer") return "AI answer";
  if (kind === "person") return targetName || "A person";
  return targetName ? `Message of ${targetName}` : "Message";
}
const ENDED: Record<string, string> = { acted: "Done", dismissed: "Nothing wrong" };
const SAID: Record<Action, string> = {
  remove_message: "Message removed",
  handled: "Report closed",
  dismiss: "Report closed",
};

export function ReportedScreen() {
  const w = useWorkspace();
  return <ReportedPage key={[client.generation, w.session?.user.id, w.company, w.policyEpoch].join(":")} />;
}

function ReportedPage() {
  const [state, setState] = useState<"open" | "closed">("open");
  return (
    <PageFrame page="/company/reported" title="Reported content" scroll={false} testID="reported">
      <View style={styles.choice}>
        <ChoiceSwitch
          label="Reports"
          options={[
            { value: "open", label: "To check" },
            { value: "closed", label: "Closed" },
          ]}
          value={state}
          onChange={setState}
        />
      </View>
      <ReportList key={state} state={state} />
    </PageFrame>
  );
}

function ReportList({ state }: { state: "open" | "closed" }) {
  const w = useWorkspace();
  const say = useMessage();
  const root = `/companies/${encodeURIComponent(w.company)}/reports`;
  const read = useExecutionRead<ReportPage>(`/reports?state=${state}`, true, undefined, { paginate: false });
  const [older, setOlder] = useState<{ of: ReportPage; reports: ContentReport[]; next: string }>();
  const [loading, setLoading] = useState<"" | "busy" | "failed">("");
  const [shown, setShown] = useState<ContentReport>();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const first = read.data;
  // After a new reading the older part no longer fits to the first one
  const more = first && older?.of === first ? older : undefined;
  const next = more ? more.next : (first?.next ?? "");
  const rows = [...(first?.reports ?? []), ...(more?.reports ?? [])];
  const moment = { zone: w.work?.company.timezone ?? "UTC", now: new Date() };

  async function loadOlder() {
    if (!first || !next || loading === "busy") return;
    setLoading("busy");
    try {
      const page = await client.request<ReportPage>(`${root}?state=${state}&after=${encodeURIComponent(next)}`);
      if (!alive.current) return;
      setOlder({ of: first, reports: [...(more?.reports ?? []), ...page.reports], next: page.next });
      setLoading("");
    } catch {
      if (alive.current) setLoading("failed");
    }
  }
  async function decide(action: Action) {
    if (!shown || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.request(`${root}/${encodeURIComponent(shown.id)}/decide`, "POST", {
        expectedVersion: shown.version,
        action,
      });
      if (!alive.current) return;
      setAsking(false);
      setOpen(false);
      say({ kind: "done", title: SAID[action] });
      read.retry();
    } catch (failure) {
      if (!alive.current) return;
      const { title, detail } = notSentMessage(failure, { title: "It was not saved" });
      setError([title, detail].filter(Boolean).join(". "));
      // Somebody else decided meanwhile
      if ((failure as { status?: unknown } | null)?.status === 409) read.retry();
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  const tryAgain = { label: "Try again", icon: icons.retry, onPress: read.retry };
  if (!first) {
    if (read.denied)
      return (
        <ScreenState
          icon={icons.lock}
          title={notAvailableText}
          detail="Only the founder, the CEO and the administrators of the company see reports."
        />
      );
    if (read.error)
      return (
        <ScreenState
          icon={icons.failed}
          title="The reports did not load"
          detail="Check your internet, then try again."
          action={tryAgain}
        />
      );
    return <Loading label="Loading the reports" />;
  }
  if (!rows.length)
    return (
      <ScreenState
        icon={icons.done}
        title={state === "open" ? "Nothing to check" : "No closed reports"}
        detail={
          state === "open"
            ? "When somebody reports a message, a person or an AI answer, it stands here."
            : "Reports stand here after somebody decided about them."
        }
      />
    );

  return (
    <>
      <FlatList
        testID="reported-list"
        style={styles.fill}
        data={rows}
        keyExtractor={({ id }) => id}
        onEndReached={loading === "failed" ? undefined : () => void loadOlder()}
        onEndReachedThreshold={1}
        renderItem={({ item, index }) => {
          const when = whenWords(item.createdAt, moment);
          const end = ENDED[item.state];
          return (
            <ListRow
              first={index === 0}
              title={reportTitle(item)}
              second={[reasonWords(item.reason), end, when].filter(Boolean).join(" · ")}
              lead={<IconBox icon={item.kind === "message" ? icons.message : item.kind === "person" ? icons.person : icons.askAi} />}
              onPress={() => {
                setShown(item);
                setError("");
                setOpen(true);
              }}
              testID="reported-row"
            />
          );
        }}
        ListFooterComponent={
          next ? (
            <View style={styles.older}>
              {loading === "failed" ? <Notice kind="red" text="The older reports did not load." /> : null}
              <Button
                label={loading === "failed" ? "Try again" : "Show older reports"}
                icon={loading === "failed" ? icons.retry : icons.expand}
                busy={loading === "busy"}
                busyLabel="Loading…"
                onPress={() => void loadOlder()}
                style={styles.olderButton}
              />
            </View>
          ) : undefined
        }
      />
      <Sheet
        open={open && w.foreground}
        title={shown ? reportTitle(shown) : "Report"}
        onClose={() => setOpen(false)}
        busy={busy}
        error={asking ? undefined : error || undefined}
      >
        {shown ? (
          <>
            {shown.excerpt ? (
              <View style={styles.quote}>
                <Text style={styles.words}>{shown.excerpt}</Text>
              </View>
            ) : shown.kind === "message" && shown.state === "open" ? (
              <Text style={styles.quiet}>The message has no text. It can hold a photo, a file or a voice note.</Text>
            ) : null}
            <FactRow icon={icons.info} label="Reason" value={reasonWords(shown.reason)} />
            {shown.details ? <FactRow icon={icons.description} label="What happened" value={shown.details} /> : null}
            <FactRow icon={icons.person} label="Reported by" value={shown.reporterName} />
            <FactRow icon={icons.time} label="Reported" value={whenWords(shown.createdAt, moment)} />
            {shown.state !== "open" ? (
              <FactRow
                icon={icons.check}
                label="Decided"
                value={[
                  shown.messageRemoved ? "Message removed" : ENDED[shown.state],
                  shown.decidedByName,
                  shown.decidedAt ? whenWords(shown.decidedAt, moment) : "",
                ]
                  .filter(Boolean)
                  .join(", ")}
              />
            ) : null}
            {shown.targetUserId ? (
              <MenuRow
                icon={icons.account}
                label={`Open ${shown.targetName}`}
                detail="Role and access"
                onPress={() => {
                  setOpen(false);
                  router.push({ pathname: "/people/[id]", params: { company: w.company, id: shown.targetUserId } });
                }}
                testID="reported-person"
              />
            ) : null}
            {shown.state === "open" ? (
              <>
                {shown.kind === "message" && !shown.messageRemoved ? (
                  <MenuRow
                    icon={icons.remove}
                    label="Remove the message"
                    detail="For everybody. This closes the report"
                    danger
                    onPress={() => {
                      setError("");
                      setAsking(true);
                    }}
                    testID="reported-remove"
                  />
                ) : null}
                <MenuRow
                  icon={icons.check}
                  label="Close, it is solved"
                  detail="For example after you talked to the person"
                  onPress={() => void decide("handled")}
                  testID="reported-handled"
                />
                <MenuRow
                  icon={icons.close}
                  label="Close, nothing is wrong"
                  onPress={() => void decide("dismiss")}
                  testID="reported-dismiss"
                />
              </>
            ) : null}
          </>
        ) : null}
        {/* Inside the sheet: an iPhone does not open a second window beside an open one */}
        <ConfirmSheet
          open={asking}
          title="Remove this message?"
          detail="Everybody in the chat sees “Message removed” in its place. The person who reported it is told."
          final
          danger
          confirmLabel="Remove"
          confirmIcon={icons.remove}
          busy={busy}
          busyLabel="Removing…"
          error={asking ? error || undefined : undefined}
          onConfirm={() => void decide("remove_message")}
          onClose={() => setAsking(false)}
        />
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  choice: { paddingHorizontal: space.lg, paddingVertical: space.md, alignItems: "flex-start" },
  older: { padding: space.lg, gap: space.md },
  olderButton: { alignSelf: "center" },
  quote: { marginHorizontal: space.lg, marginBottom: space.md, padding: space.md, backgroundColor: color.soft },
  words: { ...text.body, color: color.ink },
  quiet: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.md },
});
