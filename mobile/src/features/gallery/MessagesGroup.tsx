import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { ConnectionStrip } from "../../ui/ConnectionStrip";
import { useMessage, type AppMessage, type MessageKind } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { PermissionCard } from "../../ui/PermissionCard";
import { RadioRow } from "../../ui/RadioRow";
import { ReasonSheet } from "../../ui/ReasonSheet";
import { ShareCheckSheet } from "../../ui/ShareCheckSheet";
import { Sheet } from "../../ui/Sheet";
import { icons } from "../../ui/icons";
import { border, color, space, text } from "../../ui/theme";
import { Part, State } from "./Show";
import { LONG_NAME, LONG_TITLE, SAVED_AT, nothing } from "./examples";

type Example = { name: string; about: string; message: AppMessage };

// The six cards of docs/mobile-design/screens/Toasts.html, with their words
const CARDS: Record<MessageKind, Example> = {
  done: {
    name: "Done",
    about: "Saved, sent, approved, joined. Goes away after 4 seconds.",
    message: { kind: "done", title: "Expense approved", detail: "Finance can pay it now." },
  },
  refused: {
    name: "Refused or stopped",
    about: "Rejected, declined, removed. Stays 7 seconds when it can be undone.",
    message: {
      kind: "refused",
      title: "Kiran was not let in",
      detail: "Kiran can ask one more time.",
      action: { label: "Undo", onPress: nothing },
    },
  },
  failed: {
    name: "Failed",
    about: "Not sent, not saved, no network. Stays until the person closes it or tries again.",
    message: {
      kind: "failed",
      title: "Message not sent",
      detail: "Check your connection.",
      action: { label: "Try again", onPress: nothing },
    },
  },
  missing: {
    name: "Something is missing",
    about: "The person must do one more thing first.",
    message: { kind: "missing", title: "Finish the last check first", detail: "Then you can submit this task." },
  },
  working: {
    name: "Working on it",
    about: "Uploading, joining, calling. Changes into Done or Failed.",
    message: { kind: "working", title: "Kiran is joining", detail: "You approved the request." },
  },
  info: {
    name: "Good to know",
    about: "A small change, or a thing that is not possible here.",
    message: { kind: "info", title: "Your camera is off" },
  },
};

export function MessagesGroup() {
  return (
    <>
      <Cards />
      <Part name="Notice">
        <State id="notice" label="Grey, red, green, with a button, long">
          <Notice icon={icons.offline} text="You are offline. You can still read this page." />
          <Notice
            kind="red"
            text="The photo did not upload. Check your connection, then try again."
            action={{ label: "Try again", onPress: nothing }}
          />
          <Notice kind="green" text="Expense sent for approval." />
          <Notice text={LONG_TITLE} action={{ label: "Open the task", onPress: nothing }} />
        </State>
      </Part>
      <Part name="ConnectionStrip">
        <State id="connection" label="Every state" wide>
          <ConnectionStrip state="off" savedAt={SAVED_AT} workKept onAction={nothing} />
          <ConnectionStrip state="off" server onAction={nothing} />
          <ConnectionStrip state="noSignal" onAction={nothing} />
          <ConnectionStrip state="wifiNoInternet" onAction={nothing} />
          <ConnectionStrip state="slow" onAction={nothing} />
          <ConnectionStrip state="trying" onAction={nothing} />
          <ConnectionStrip state="back" onAction={nothing} />
        </State>
      </Part>
      <Part name="PermissionCard">
        <State id="permission-card" label="The phone does not allow it">
          <PermissionCard
            icon={icons.cameraOff}
            title="Camera is off for this app"
            detail="Turn it on in Settings to show your picture in calls."
            onOpenSettings={nothing}
          />
        </State>
      </Part>
      <Sheets />
    </>
  );
}

function Cards() {
  const say = useMessage();
  return (
    <Part name="Message">
      <Text style={styles.intro}>
        It drops in under the top bar, so it never covers the message box or the main button. The icon, the colour and
        the words always say the same thing.
      </Text>
      <View style={styles.cards}>
        {Object.values(CARDS).map(({ name, about, message }) => (
          <View key={message.kind} style={styles.card}>
            <Button label={name} onPress={() => say(message)} testID={`gallery-say-${message.kind}`} />
            <Text style={styles.about}>{about}</Text>
          </View>
        ))}
        <View style={styles.card}>
          <Button
            label="Long words"
            onPress={() =>
              say({
                kind: "failed",
                title: `${LONG_NAME} did not get the message`,
                detail: LONG_TITLE,
                action: { label: "Try again", onPress: nothing },
              })
            }
            testID="gallery-say-long"
          />
          <Text style={styles.about}>A long name and a long second line.</Text>
        </View>
      </View>
    </Part>
  );
}

type SheetName = "sheet" | "confirm" | "final" | "busy" | "error" | "reason" | "share";

const SHEETS: readonly { name: SheetName; label: string }[] = [
  { name: "sheet", label: "Sheet with a list" },
  { name: "confirm", label: "Confirm" },
  { name: "final", label: "Confirm, cannot be undone" },
  { name: "busy", label: "Confirm, busy" },
  { name: "error", label: "Confirm, it did not work" },
  { name: "reason", label: "Reason" },
  { name: "share", label: "Share check" },
];

const BUSY_FOR = 6000; // a busy sheet cannot be closed, so this one ends by itself

function Sheets() {
  const [open, setOpen] = useState<SheetName | null>(null);
  const [period, setPeriod] = useState("month");
  const close = () => setOpen(null);
  const show = (name: SheetName) => {
    setOpen(name);
    if (name === "busy") setTimeout(() => setOpen((now) => (now === "busy" ? null : now)), BUSY_FOR);
  };
  return (
    <Part name="Sheet, ConfirmSheet, ReasonSheet, ShareCheckSheet">
      <State id="sheets" label="A tap opens each of them" row>
        {SHEETS.map(({ name, label }) => (
          <Button key={name} label={label} onPress={() => show(name)} testID={`gallery-open-${name}`} />
        ))}
      </State>

      <Sheet open={open === "sheet"} title="Which period?" onClose={close}>
        <RadioRow label="This month" selected={period === "month"} onPress={() => setPeriod("month")} />
        <RadioRow label="Last month" selected={period === "last"} onPress={() => setPeriod("last")} />
        <RadioRow label="This year" detail="1 April to today" selected={period === "year"} onPress={() => setPeriod("year")} />
      </Sheet>
      <ConfirmSheet
        open={open === "confirm" || open === "busy" || open === "error"}
        title="Approve this expense?"
        detail="Finance can pay it after you approve."
        detailIcon={icons.finance}
        confirmLabel="Approve ₹12,500.00"
        confirmIcon={icons.check}
        busy={open === "busy"}
        busyLabel="Approving…"
        error={open === "error" ? "The expense was not approved. Check your connection, then try again." : undefined}
        onConfirm={close}
        onClose={close}
      >
        <Text style={styles.amount}>₹12,500.00</Text>
        <Text style={styles.words}>Factory safety refresher</Text>
      </ConfirmSheet>
      <ConfirmSheet
        open={open === "final"}
        title="Delete this task?"
        detail={LONG_TITLE}
        confirmLabel="Delete task"
        confirmIcon={icons.remove}
        danger
        final
        onConfirm={close}
        onClose={close}
      />
      <ReasonSheet
        open={open === "reason"}
        title="Reject this expense?"
        label="Tell Ananya why"
        help="Ananya sees these words."
        confirmLabel="Reject expense"
        confirmIcon={icons.close}
        danger
        onConfirm={close}
        onClose={close}
      />
      <ShareCheckSheet
        open={open === "share"}
        contents={["12 expenses", "Names of 4 people", "Amounts in rupees"]}
        onShare={close}
        onClose={close}
      />
    </Part>
  );
}

const styles = StyleSheet.create({
  intro: { ...text.lead, color: color.ink, paddingHorizontal: space.lg, paddingTop: space.md },
  cards: { paddingHorizontal: space.lg, paddingTop: space.lg },
  card: {
    alignItems: "flex-start",
    gap: space.sm,
    paddingVertical: space.lg,
    borderTopWidth: border.control,
    borderTopColor: color.line,
  },
  about: { ...text.body, color: color.ink },
  amount: { ...text.amount, color: color.ink },
  words: { ...text.body, color: color.ink },
});
