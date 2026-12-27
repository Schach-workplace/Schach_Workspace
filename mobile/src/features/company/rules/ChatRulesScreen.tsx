// No drawing: follows CompanySettings
// M11-T06.2: how long chat content stays, guests in meetings, what may not be deleted, and who can change it. Every
// change opens a sheet and is saved alone.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  daysText,
  editorChoices,
  RETENTION_FIELDS,
  type ConnectPolicy,
  type EditorRole,
  type PolicyArea,
  type RetentionClass,
  type RetentionHold,
  type RetentionRule,
} from "../../../../../shared/communication/policy";
import { canAdmin } from "../../../taskCollaboration";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { OnOff } from "../../../ui/OnOff";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { TextButton } from "../../../ui/TextButton";
import { border, color, space, text } from "../../../ui/theme";
import { isOffline, PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { MAX_GUEST_LINK_USES } from "../../../../../shared/communication/meetingGuests";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { deadlineText } from "../../tasks/taskDetailWords";
import { HoldSheet } from "./HoldSheet";
import { KeepContentSheet } from "./KeepContentSheet";
import { RuleChoiceSheet, type RuleChoice } from "./RuleChoiceSheet";
import { useChatRules, type ChatRules, type SimpleChange } from "./useChatRules";

const WHO: Readonly<Record<EditorRole, string>> = {
  admin: "Founder, CEO and Company admin",
  ceo: "Founder and CEO",
  founder: "Only the founder",
};
const ONLY: Readonly<Record<EditorRole, string>> = {
  admin: "Only the founder, the CEO and a Company admin can change this.",
  ceo: "Only the founder and the CEO can change this.",
  founder: "Only the founder can change this.",
};
const PARTS: Readonly<Record<PolicyArea, { label: string; change: (role: EditorRole) => SimpleChange }>> = {
  retention: { label: "Keep content", change: (role) => ({ retentionEditor: role }) },
  guests: { label: "Meeting guests", change: (role) => ({ guestEditor: role }) },
  holds: { label: "Do not delete", change: (role) => ({ holdEditor: role }) },
  exports: { label: "Activity record", change: (role) => ({ exportEditor: role }) },
};
const AREAS: readonly PolicyArea[] = ["retention", "guests", "holds", "exports"];

const LINK_TIMES: readonly { label: string; minutes: number | null }[] = [
  { label: "1 hour", minutes: 60 },
  { label: "1 day", minutes: 1440 },
  { label: "7 days", minutes: 10080 },
  { label: "30 days", minutes: 43200 },
  { label: "Until the meeting ends", minutes: null },
];
const LINK_GUESTS: readonly { label: string; uses: number | null }[] = [
  { label: "1 guest", uses: 1 },
  { label: "5 guests", uses: 5 },
  { label: "10 guests", uses: 10 },
  { label: "25 guests", uses: 25 },
  { label: "50 guests", uses: 50 },
  { label: "100 guests", uses: 100 },
  { label: `${MAX_GUEST_LINK_USES} guests`, uses: null },
];
/** Somebody can have saved another number on the web. */
const linkTime = (minutes: number | null) =>
  LINK_TIMES.find((one) => one.minutes === minutes)?.label ?? `${minutes?.toLocaleString("en-IN")} minutes`;
const linkGuests = (uses: number | null) => LINK_GUESTS.find((one) => one.uses === uses)?.label ?? `${uses} guests`;
/** "365 days", and "90 days, the default" when the company never set its own number. */
const keptFor = ({ days, source }: RetentionRule) =>
  source === "deployment" ? `${daysText(days)}, the default` : daysText(days);
const withNow = (choices: RuleChoice[], now: string, change: SimpleChange) =>
  choices.some(({ label }) => label === now) ? choices : [...choices, { label: now, change }];

export function ChatRulesScreen() {
  const w = useWorkspace();
  const { company, work } = w;
  const { strip } = useConnection();
  const [leads, setLeads] = useState<boolean | null>(null);
  if (work && leads !== canAdmin(work)) setLeads(canAdmin(work));
  const rules = useChatRules(company, !!leads, w.foreground && !!work);
  const [pulled, setPulled] = useState(false);
  if (pulled && rules.state !== "loading") setPulled(false);
  const { policy, state } = rules;

  return (
    <PageFrame
      page="/company/chat-rules"
      title="Chat and recording rules"
      offlineTitle="These rules need internet"
      onRefresh={
        leads
          ? () => {
              setPulled(true);
              rules.reload();
            }
          : undefined
      }
      refreshing={pulled}
      testID="chat-rules"
    >
      {leads === null ? (
        <Loading label="Checking your access" />
      ) : !leads || state === "denied" ? (
        <ScreenState
          icon={icons.lock}
          title="You cannot open these rules"
          detail="Only the founder, the CEO and a Company admin can see them."
        />
      ) : policy ? (
        <Rules policy={policy} rules={rules} />
      ) : state === "failed" ? (
        <ScreenState
          icon={isOffline(strip) ? icons.offline : icons.failed}
          title="The rules did not load"
          detail={isOffline(strip) ? "Check your connection." : "Try again in a moment."}
          action={{ label: "Try again", icon: icons.retry, onPress: rules.reload }}
        />
      ) : (
        <Loading label="Loading the rules" />
      )}
    </PageFrame>
  );
}

type OpenSheet =
  | { is: "keep"; kind: RetentionClass }
  | { is: "guests"; stop: boolean }
  | { is: "time" | "uses" | "hold" }
  | { is: "end"; hold: RetentionHold }
  | { is: "editor"; area: PolicyArea };

function Rules({ policy, rules }: { policy: ConnectPolicy; rules: ChatRules }) {
  const { company, work, foreground } = useWorkspace();
  const say = useMessage();
  const [now] = useState(() => new Date());
  // The last sheet stays while it goes down, and every opening starts new
  const [shown, setShown] = useState<{ sheet: OpenSheet; open: boolean; round: number } | null>(null);
  const show = (sheet: OpenSheet) => {
    rules.clearError();
    rules.forgetCheck();
    setShown((old) => ({ sheet, open: true, round: (old?.round ?? 0) + 1 }));
  };
  const close = () => {
    rules.clearError();
    rules.forgetCheck();
    setShown((old) => (old ? { ...old, open: false } : null));
  };
  const saved = (title: string) => () => {
    close();
    say({ kind: "done", title });
  };

  const zone = work?.company.timezone || "Asia/Kolkata";
  const moment = (at: string) => deadlineText({ deadlineMode: "timed", dueAt: at }, zone, now);
  const { can, guests, editors, holds } = policy;
  const reason = (area: PolicyArea) =>
    can[area] ? null : <Text style={styles.quiet}>{ONLY[editors[area]] ?? "You cannot change this."}</Text>;
  const removed = policy.removedLast30Days.filter(({ count }) => count > 0);
  const place = (hold: RetentionHold) =>
    hold.scope === "company" ? "" : hold.hidden ? "A private chat you are not in" : (hold.title ?? "One chat");
  const holdTitle = (hold: RetentionHold) => [hold.label, place(hold)].filter(Boolean).join(", ");

  const sheet = shown?.sheet;
  const round = shown?.round;
  const frame = { open: !!shown?.open && foreground, onClose: close };
  const timeNow = linkTime(guests.linkMaxMinutes);
  const usesNow = linkGuests(guests.linkMaxUses);

  return (
    <>
      {rules.state === "failed" ? (
        <View style={styles.around}>
          <Notice
            kind="red"
            text="The rules did not load again. You see the rules of before."
            action={{ label: "Try again", onPress: rules.reload }}
          />
        </View>
      ) : null}

      <SectionTitle title="Keep content" />
      <View style={styles.card}>
        {RETENTION_FIELDS.map(({ kind, label }) => (
          <RuleRow
            key={kind}
            label={label}
            value={keptFor(policy.retention[kind])}
            testID={`rules-keep-${kind}`}
            onChange={can.retention ? () => show({ is: "keep", kind }) : undefined}
          />
        ))}
      </View>
      <View style={styles.notes}>
        {reason("retention")}
        <Text style={styles.quiet}>
          {policy.lastSweepAt ? `Last cleaned up ${moment(policy.lastSweepAt)}` : "Nothing was cleaned up yet."}
        </Text>
        <Text style={styles.quiet}>
          {removed.length
            ? `Removed in the last 30 days: ${removed.map(({ label, count }) => `${label} ${count.toLocaleString("en-IN")}`).join(", ")}`
            : "Nothing was removed in the last 30 days."}
        </Text>
        {policy.rooms.length ? <Text style={styles.strong}>Chats with their own rule</Text> : null}
        {policy.rooms.map((room) => (
          <Text key={room.conversationId} style={styles.quiet}>
            {`${room.title}: ${RETENTION_FIELDS.map(({ kind, label }) => `${label} ${daysText(room.retention[kind].days)}`).join(", ")}`}
          </Text>
        ))}
        {policy.moreRooms ? <Text style={styles.quiet}>More chats have their own rule.</Text> : null}
        {policy.hiddenRooms ? (
          <Text style={styles.quiet}>
            {policy.hiddenRooms === 1
              ? "1 private chat has its own rule."
              : `${policy.hiddenRooms} private chats have their own rule.`}
          </Text>
        ) : null}
      </View>

      <SectionTitle title="Meeting guests" />
      <View style={styles.card}>
        {can.guests ? (
          <OnOff
            label="Guests may join"
            detail="A host lets each guest in."
            value={guests.allowed}
            onChange={() => show({ is: "guests", stop: guests.allowed })}
          />
        ) : (
          <RuleRow label="Guests may join" value={guests.allowed ? "On" : "Off"} />
        )}
        {guests.allowed ? (
          <>
            <RuleRow
              label="A link works for"
              value={timeNow}
              testID="rules-link-time"
              onChange={can.guests ? () => show({ is: "time" }) : undefined}
            />
            <RuleRow
              label="Guests per link"
              value={usesNow}
              testID="rules-link-guests"
              onChange={can.guests ? () => show({ is: "uses" }) : undefined}
            />
          </>
        ) : null}
      </View>
      {can.guests ? null : <View style={styles.notes}>{reason("guests")}</View>}

      <SectionTitle title="Do not delete" />
      {holds.length ? (
        <View testID="rules-holds" style={styles.card}>
          {holds.map((hold) => {
            const title = holdTitle(hold);
            const person = work?.people.find(({ id }) => id === hold.placedBy)?.name ?? "An administrator";
            const facts = [hold.hidden ? "" : hold.reason, person, moment(hold.placedAt)].filter(Boolean).join(", ");
            return (
              <ListRow
                key={hold.id}
                title={title}
                second={facts}
                spokenLabel={`${title}, ${facts}`}
                testID="rules-hold"
                end={
                  can.holds ? (
                    <TextButton
                      label="End"
                      spokenLabel={`End, ${title}`}
                      testID="rules-hold-end"
                      onPress={() => {
                        show({ is: "end", hold });
                        void rules.checkHold(hold);
                      }}
                    />
                  ) : undefined
                }
              />
            );
          })}
        </View>
      ) : (
        <Text style={[styles.quiet, styles.around]}>Nothing is on hold</Text>
      )}
      <View style={styles.notes}>
        {reason("holds")}
        {can.holds ? (
          <Button label="Stop deletion" icon={icons.pause} testID="rules-stop" onPress={() => show({ is: "hold" })} />
        ) : null}
      </View>

      <SectionTitle title="Who can change this" />
      <View style={styles.card}>
        {AREAS.map((area) => (
          <RuleRow
            key={area}
            label={PARTS[area].label}
            value={WHO[editors[area]] ?? "Not known"}
            testID={`rules-who-${area}`}
            onChange={
              can[area] && editorChoices(policy.role, editors[area]).length > 1
                ? () => show({ is: "editor", area })
                : undefined
            }
          />
        ))}
      </View>

      {can.exports ? (
        <View style={[styles.card, styles.last]}>
          <ListRow
            title="Activity record"
            second="Ask for a file of who did what"
            testID="rules-activity-record"
            onPress={() => router.push({ pathname: "/company/activity-record", params: { company } })}
          />
        </View>
      ) : null}

      {sheet?.is === "keep" ? (
        <KeepContentSheet
          key={round}
          {...frame}
          kind={sheet.kind}
          policy={policy}
          rules={rules}
          onSaved={saved("Rule saved")}
        />
      ) : null}
      {sheet?.is === "guests" ? (
        <ConfirmSheet
          open={frame.open}
          title={sheet.stop ? "Stop guests?" : "Let guests join?"}
          detail={
            sheet.stop
              ? "Nobody from outside can join a meeting then. The links that are out now stop working."
              : "People from outside can ask to join with a link. A host lets each of them in."
          }
          confirmLabel={rules.stale ? "Load again" : sheet.stop ? "Stop guests" : "Let guests join"}
          confirmIcon={rules.stale ? icons.retry : sheet.stop ? icons.linkStopped : icons.guestLink}
          danger={sheet.stop && !rules.stale}
          busy={rules.busy}
          busyLabel="Saving…"
          error={rules.error || undefined}
          onConfirm={async () => {
            if (rules.stale) return rules.reload();
            if (await rules.save({ guestsAllowed: !sheet.stop }))
              saved(sheet.stop ? "Guests cannot join now" : "Guests may join now")();
          }}
          onClose={close}
        />
      ) : null}
      {sheet?.is === "time" ? (
        <RuleChoiceSheet
          key={round}
          {...frame}
          title="A link works for"
          intro="A link never works after its meeting ends."
          now={timeNow}
          choices={withNow(
            LINK_TIMES.map(({ label, minutes }) => ({ label, change: { guestLinkMaxMinutes: minutes } })),
            timeNow,
            { guestLinkMaxMinutes: guests.linkMaxMinutes },
          )}
          rules={rules}
          onSaved={saved("Rule saved")}
        />
      ) : null}
      {sheet?.is === "uses" ? (
        <RuleChoiceSheet
          key={round}
          {...frame}
          title="Guests per link"
          now={usesNow}
          choices={withNow(
            LINK_GUESTS.map(({ label, uses }) => ({ label, change: { guestLinkMaxUses: uses } })),
            usesNow,
            { guestLinkMaxUses: guests.linkMaxUses },
          )}
          rules={rules}
          onSaved={saved("Rule saved")}
        />
      ) : null}
      {sheet?.is === "editor" ? (
        <RuleChoiceSheet
          key={round}
          {...frame}
          title={`Who can change: ${PARTS[sheet.area].label}`}
          now={WHO[editors[sheet.area]]}
          choices={editorChoices(policy.role, editors[sheet.area]).map((role) => ({
            label: WHO[role],
            change: PARTS[sheet.area].change(role),
          }))}
          rules={rules}
          onSaved={saved("Rule saved")}
        />
      ) : null}
      {sheet?.is === "hold" ? (
        <HoldSheet key={round} {...frame} policy={policy} rules={rules} onSaved={saved("Deletion is stopped")} />
      ) : null}
      {sheet?.is === "end" ? (
        <ConfirmSheet
          open={frame.open}
          title="End this hold?"
          detail={[
            `${holdTitle(sheet.hold)}, since ${moment(sheet.hold.placedAt)}.`,
            rules.checked?.words ?? (rules.busy ? "We check what is deleted then." : ""),
          ]
            .filter(Boolean)
            .join(" ")}
          confirmLabel={rules.stale ? "Load again" : rules.checked ? "End hold" : "Check again"}
          confirmIcon={rules.checked ? icons.check : icons.retry}
          danger={!!rules.checked}
          busy={rules.busy}
          busyLabel={rules.checked ? "Ending…" : "Checking…"}
          error={rules.error || undefined}
          onConfirm={async () => {
            if (rules.stale) {
              close();
              rules.reload();
            } else if (!rules.checked) void rules.checkHold(sheet.hold);
            else if (await rules.endHold(sheet.hold)) saved("The hold has ended")();
          }}
          onClose={close}
        />
      ) : null}
    </>
  );
}

type RuleRowProps = { label: string; value: string; onChange?: () => void; testID?: string };

/** One rule: its name, its value, and Change for people with the right. */
function RuleRow({ label, value, onChange, testID }: RuleRowProps) {
  return (
    <ListRow
      title={label}
      second={value}
      trail={onChange ? "Change" : undefined}
      spokenLabel={`${label}, ${value}${onChange ? ", Change" : ""}`}
      onPress={onChange}
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  card: { borderTopWidth: border.line, borderTopColor: color.line },
  last: { marginTop: space.block, marginBottom: space.block },
  around: { paddingHorizontal: space.lg, paddingVertical: space.md },
  notes: { paddingHorizontal: space.lg, paddingTop: space.md, gap: space.sm },
  quiet: { ...text.note, color: color.sub },
  strong: { ...text.noteStrong, color: color.ink },
});
