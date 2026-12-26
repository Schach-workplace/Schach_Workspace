// M10-T04 (NotifySettings): what may disturb, on this phone. A row stands here only when the server knows its value.
import { router } from "expo-router";
import type { ReactNode } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { openPhoneSettings } from "../../../callsNative/bridge";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { IconBox } from "../../../ui/IconBox";
import { icons, type AppIcon } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { OnOff } from "../../../ui/OnOff";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { TextButton } from "../../../ui/TextButton";
import { border, color, space, text } from "../../../ui/theme";
import { timeLabel } from "../../../ui/TimeField";
import { HOME_ZONE } from "../../home/homeParts";
import { untilWords } from "../../inbox/inboxModel";
import { NeedsInternet } from "../../shell/NeedsInternet";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useCallReadiness, type Readiness } from "../useCallReadiness";
import type { PhoneSettings, PhoneSwitch } from "./notifySettingsApi";
import { useNotifySettings, type PauseChoice, type PauseView } from "./useNotifySettings";

// Another company, person or right: everything is read again
export function NotifySettingsScreen() {
  const w = useWorkspace();
  return <NotifySettingsPage key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`} />;
}

function NotifySettingsPage() {
  const w = useWorkspace();
  const { strip } = useConnection();
  const offline = phoneOffline(strip);
  const page = useNotifySettings(() => !offline);
  const { readiness, turnOn, openSettings } = useCallReadiness();
  const companies = w.session?.companies ?? [];
  const companyName = companies.find(({ id }) => id === w.company)?.name ?? "this company";
  const several = companies.length > 1;
  const alerts = readiness?.rows.find(({ id }) => id === "alerts");
  const { settings } = page;

  if (page.status !== "ready")
    return (
      <Frame>
        {page.status === "loading" ? (
          <Loading label="Loading your settings" />
        ) : offline ? (
          <NeedsInternet title="Notifications need internet" onRetry={page.readAgain} />
        ) : (
          <ScreenState
            icon={icons.failed}
            title="Your settings did not load"
            detail="Nothing was changed. Try again in a moment."
            action={{ label: "Try again", icon: icons.retry, onPress: page.readAgain }}
          />
        )}
      </Frame>
    );

  return (
    <Frame>
      {alerts?.state === "off" ? (
        <View style={styles.notice}>
          <Notice
            kind="red"
            icon={icons.pauseAlerts}
            text="Notifications are off on this phone. You do not hear calls or messages while the app is closed."
            action={
              alerts.canAsk
                ? { label: "Turn on", spokenLabel: "Turn on notifications", onPress: () => turnOn("alerts") }
                : { label: "Open phone settings", onPress: () => openSettings(alerts) }
            }
          />
        </View>
      ) : null}

      <Pause pause={page.pause} busy={page.pausing} onPause={page.setPause} zone={w.work?.company.timezone || HOME_ZONE} />

      {page.noPhone ? (
        <View style={styles.notice}>
          <Notice
            text={
              Platform.OS === "web"
                ? "Choose what to hear in the app on your phone."
                : "This phone is not known to the server yet, so its settings cannot show."
            }
            action={
              Platform.OS === "web"
                ? undefined
                : { label: "Try again", onPress: () => void w.registerDevice().catch(() => page.readAgain()) }
            }
          />
        </View>
      ) : null}
      {settings ? (
        <>
          <SectionTitle title="Tell me about" />
          {several ? <Text style={styles.scope}>{`On this phone, for ${companyName}.`}</Text> : null}
          <TellMeAbout
            settings={settings}
            saving={page.saving}
            viewer={w.work?.me.role === "viewer"}
            onChange={page.change}
          />
        </>
      ) : null}

      <SectionTitle title="This phone" />
      <ThisPhone readiness={readiness} settings={settings} company={w.company} />
      {several && settings?.muted !== undefined ? (
        <OnOff
          icon={icons.place}
          label={`Alerts from ${companyName}`}
          detail={settings.muted ? "Nothing from this company reaches this phone" : "Your other companies have their own switch"}
          value={!settings.muted}
          busy={page.saving.includes("muted")}
          onChange={(on) => page.change("muted", !on)}
        />
      ) : null}
    </Frame>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <PageFrame
      page="/notification-settings"
      title="Notifications"
      subtitle="Choose what may disturb you"
      offlineTitle="Notifications need internet"
      testID="notify-settings"
      contentStyle={styles.page}
    >
      {children}
    </PageFrame>
  );
}

const PAUSES = [
  { value: "off", label: "Not paused" },
  { value: "1", label: "1 hour", spokenLabel: "Pause for 1 hour" },
  { value: "8", label: "8 hours", spokenLabel: "Pause for 8 hours" },
] as const satisfies readonly { value: PauseChoice; label: string; spokenLabel?: string }[];

type PauseProps = { pause: PauseView; busy: boolean; onPause: (choice: PauseChoice) => void; zone: string };

function Pause({ pause, busy, onPause, zone }: PauseProps) {
  const { choice, until, only } = pause;
  const paused = choice !== "off";
  const where = only.length ? ` Only in ${only.join(", ")}.` : "";
  const end = until ? `until ${untilWords(until, { zone, now: new Date() })}` : "until you turn it on";
  return (
    <>
      <SectionTitle title="Pause everything" />
      <View style={styles.pause}>
        <ChoiceSwitch<PauseView["choice"]> label="Pause everything" options={PAUSES} value={choice} onChange={(next) => next !== "other" && onPause(next)} />
        <View accessibilityLiveRegion="polite" collapsable={false}>
          {busy ? (
            <Text style={styles.line}>Saving…</Text>
          ) : paused ? (
            <Text style={styles.line}>{`Paused ${end}.${where} Calls do not ring either.`}</Text>
          ) : null}
        </View>
        {choice === "open" || busy ? null : (
          <TextButton
            label="Pause until I turn it on"
            onPress={() => onPause("open")}
            style={styles.open}
            testID="notify-pause-open"
          />
        )}
      </View>
    </>
  );
}

type Row = { name: PhoneSwitch; icon: AppIcon; label: string; on: string; off: string; turned?: boolean };

// `turned`: the server keeps the opposite of what the row says
const ROWS: readonly Row[] = [
  {
    name: "calls", icon: icons.call, label: "Calls",
    on: "Rings even when the app is closed", off: "Does not ring. You still see a missed call",
  },
  {
    name: "mentionsOnly", icon: icons.chat, label: "Messages", turned: true,
    on: "Every new message", off: "Only messages that mention you",
  },
  {
    name: "mentions", icon: icons.mention, label: "Mentions",
    on: "When someone writes your name", off: "No alert when someone writes your name",
  },
  {
    name: "meetings", icon: icons.meetings, label: "Meetings",
    on: "Reminders, invitations and people who wait", off: "No reminders, no invitations",
  },
  {
    name: "work", icon: icons.tasks, label: "Work",
    on: "Tasks, approvals and reports", off: "They still wait in your Inbox",
  },
  {
    name: "showDetails", icon: icons.hidden, label: "Show details on the lock screen",
    on: "Names and words are shown", off: "Names and words are hidden",
  },
  {
    name: "sound", icon: icons.sound, label: "Sound",
    on: "An alert makes a sound", off: "Alerts are silent. Calls still ring",
  },
];

type TellMeAboutProps = {
  settings: PhoneSettings;
  saving: readonly PhoneSwitch[];
  viewer: boolean;
  onChange: (name: PhoneSwitch, value: boolean) => void;
};

function TellMeAbout({ settings, saving, viewer, onChange }: TellMeAboutProps) {
  return (
    <View style={styles.rows}>
      {ROWS.map(({ name, icon, label, on, off, turned = false }) => {
        const saved = settings[name];
        // Android keeps the sound in the phone settings, for each group of alerts
        if (saved === undefined || (name === "sound" && Platform.OS === "android")) return null;
        if (name === "calls" && viewer)
          return (
            <ListRow
              key={name}
              title={label}
              second="With your role calls do not ring. Meetings never ring, they send a reminder."
              lead={<IconBox icon={icon} />}
            />
          );
        const value = saved !== turned;
        const nothing = name === "mentionsOnly" && settings.mentions === false;
        return (
          <OnOff
            key={name}
            icon={name === "showDetails" && value ? icons.review : icon}
            label={label}
            detail={value ? on : nothing ? "No alert for a new message" : off}
            value={value}
            busy={saving.includes(name)}
            onChange={(next) => onChange(name, next !== turned)}
          />
        );
      })}
    </View>
  );
}

const COUNT = ["", "One setting is off", "Two settings are off", "Three settings are off"];

/** What the row says about the page behind it. Undefined: the phone has not answered. */
function callWords(readiness: Readiness | null): string {
  if (!readiness) return "Checking this phone";
  if (readiness.verdict === "viewer") return "With your role calls do not ring";
  const off = readiness.rows.filter(({ state }) => state === "off").length;
  if (off) return COUNT[off] ?? `${off} settings are off`;
  return readiness.verdict === "unknown" ? "See if calls can ring" : "Everything is on";
}

type ThisPhoneProps = { readiness: Readiness | null; settings: PhoneSettings | null | undefined; company: string };

function ThisPhone({ readiness, settings, company }: ThisPhoneProps) {
  const say = useMessage();
  const quiet = !settings
    ? "When your phone stays quiet"
    : settings.quietStart && settings.quietEnd
      ? `${timeLabel(settings.quietStart)} to ${timeLabel(settings.quietEnd)}`
      : "Off";
  return (
    <View>
      <ListRow
        first
        title="Calls on this phone"
        second={callWords(readiness)}
        lead={<IconBox icon={icons.call} />}
        onPress={() => router.push({ pathname: "/call-setup", params: { company } })}
        testID="notify-call-setup"
      />
      <ListRow
        title="Quiet hours"
        second={quiet}
        lead={<IconBox icon={icons.time} />}
        onPress={() => router.push({ pathname: "/quiet-hours", params: { company } })}
        testID="notify-quiet-hours"
      />
      {Platform.OS === "android" ? (
        <ListRow
          title="Sound"
          second="For each kind of alert, in your phone settings"
          lead={<IconBox icon={icons.sound} />}
          onPress={() =>
            void openPhoneSettings("alerts").catch(() =>
              say({ kind: "failed", title: "The phone settings did not open", detail: "Open them on your phone." }),
            )
          }
          testID="notify-sound"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: space.block },
  notice: { paddingTop: space.lg, paddingHorizontal: space.lg },
  pause: { paddingHorizontal: space.lg, paddingBottom: space.sm },
  line: { ...text.note, color: color.ink, paddingTop: space.sm },
  open: { alignSelf: "flex-start" },
  scope: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.sm },
  rows: { borderTopWidth: border.line, borderTopColor: color.line },
});
