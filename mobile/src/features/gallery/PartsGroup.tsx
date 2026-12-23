import { useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { DateChoice } from "../../ui/DateChoice";
import { Field } from "../../ui/Field";
import { FloatingButton } from "../../ui/FloatingButton";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { OnOff } from "../../ui/OnOff";
import { PermissionCard } from "../../ui/PermissionCard";
import { ScreenState } from "../../ui/ScreenState";
import { icons } from "../../ui/icons";
import { border, color, radius, space, text } from "../../ui/theme";
import { companyDate } from "../../workDates";
import { NoInsets } from "./Show";
import { TIME_ZONE, nothing } from "./examples";

// The same order, words and width as docs/mobile-design/screens/Parts.html, for a comparison side by side.
// Its three columns stand under each other here.
export function PartsGroup() {
  return (
    <View style={styles.all}>
      <Section id="list-button" title="Main button on a list" note="It floats at the bottom right, 52 high, so the list stays visible.">
        <View style={styles.list}>
          <View style={styles.listRow} />
          <View style={styles.listRow} />
          <FloatingButton main={{ label: "New task", icon: icons.add, onPress: nothing }} />
        </View>
      </Section>
      <Section
        id="form-button"
        title="Main button on a form"
        note="A slim white strip. The note says what is missing. The button is only as wide as its words."
      >
        <NoInsets>
          <View style={styles.form}>
            <ActionStrip aboveTabs note="Deadline is missing" noteIcon={icons.record}>
              <Button kind="primary" label="Create task" icon={icons.check} onPress={nothing} />
            </ActionStrip>
            <ActionStrip aboveTabs>
              <Button label="Reject" icon={icons.close} onPress={nothing} />
              <Button kind="primary" label="Approve" icon={icons.check} onPress={nothing} />
            </ActionStrip>
          </View>
        </NoInsets>
      </Section>
      <Section id="small-buttons" title="Small buttons" note="46 high, round ends. Easy to press, and light on the screen.">
        <View style={styles.buttons}>
          <Button kind="dark" label="Join" onPress={nothing} />
          <Button label="Take photo" icon={icons.photo} onPress={nothing} />
          <Button kind="danger" label="Delete it" onPress={nothing} />
          <Button label="Keyboard focus" onPress={nothing} />
        </View>
      </Section>
      <OnAndOff />
      <Fields />
      <DateWithoutTyping />
      <Undo />
      <Section id="notices" title="Messages">
        <View style={styles.notices}>
          <Notice
            icon={icons.offline}
            text="You are offline. You can still read this page. Chat messages will send later."
          />
          <Notice kind="red" text="The photo did not upload. Check your connection, then try again." />
          <Notice kind="green" text="Expense sent for approval." />
        </View>
      </Section>
      <Section id="permission" title="Permission needed">
        <PermissionCard
          icon={icons.micOff}
          title="Microphone is off for this app"
          detail="Turn it on in Settings to speak in calls."
          onOpenSettings={nothing}
        />
      </Section>
      <Section id="nothing" title="Nothing here yet">
        <Card>
          <ScreenState
            icon={icons.tasks}
            title="No tasks due today"
            detail="Your next task is due on Sun 27 Dec."
            action={{ label: "See the next 7 days", icon: icons.calendar, onPress: nothing }}
          />
        </Card>
      </Section>
    </View>
  );
}

type SectionProps = { id: string; title: string; note?: string; children: ReactNode };

function Section({ id, title, note, children }: SectionProps) {
  return (
    <View testID={`gallery-parts-${id}`} collapsable={false}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {children}
      {note ? <Text style={styles.note}>{note}</Text> : null}
    </View>
  );
}

function OnAndOff() {
  const [hours, setHours] = useState(true);
  const [mentions, setMentions] = useState(true);
  const [sound, setSound] = useState(false);
  return (
    <Section id="on-off" title="On and off">
      <OnOff label="Working hours only" value={hours} onChange={setHours} />
      <OnOff label="Mention alerts" value={mentions} onChange={setMentions} />
      <OnOff label="Sound" value={sound} onChange={setSound} />
    </Section>
  );
}

function Fields() {
  const [hours, setHours] = useState("2.5");
  const [note, setNote] = useState("");
  return (
    <Section id="fields" title="Fields">
      <View style={styles.fields}>
        <Field
          label="Hours worked"
          required
          icon={icons.effort}
          help="More than 0, up to 24."
          value={hours}
          onChangeText={setHours}
          keyboardType="decimal-pad"
        />
        <Field
          label="Note"
          required
          error={note.trim() ? undefined : "Say what you worked on."}
          value={note}
          onChangeText={setNote}
        />
      </View>
    </Section>
  );
}

function DateWithoutTyping() {
  const [day, setDay] = useState(() => companyDate(new Date(), TIME_ZONE));
  return (
    <Section
      id="date"
      title="Date without typing"
      note="The same picker is used for tasks, reminders, time, meetings and expenses."
    >
      <DateChoice label="Deadline" value={day} onChange={setDay} timeZone={TIME_ZONE} />
    </Section>
  );
}

function Undo() {
  const say = useMessage();
  const archive = () =>
    say({ kind: "done", title: "Chat archived", action: { label: "Undo", onPress: nothing } });
  return (
    <Section id="undo" title="Undo" note="Use Undo where a change can be reversed. Ask first where it cannot.">
      <Button label="Archive this chat" onPress={archive} testID="gallery-say-undo" style={styles.start} />
    </Section>
  );
}

// These sizes belong to the picture and not to the app
const COLUMN = 331; // width of one column in the picture, so that the lines break in the same place
const LIST_HEIGHT = 150;
const LIST_ROW = 58;

const styles = StyleSheet.create({
  all: { width: "100%", maxWidth: COLUMN + 2 * space.lg, paddingHorizontal: space.lg, paddingTop: space.xxl, gap: 2 * space.block },
  title: { ...text.stateTitle, color: color.ink, marginBottom: space.lg },
  note: { ...text.lead, color: color.sub, marginTop: space.md },
  list: { height: LIST_HEIGHT, borderRadius: radius.card, overflow: "hidden", backgroundColor: color.page },
  listRow: {
    height: LIST_ROW,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  form: {
    gap: space.wide,
    paddingTop: space.wide,
    borderWidth: border.line,
    borderColor: color.line,
    borderRadius: radius.card,
    overflow: "hidden",
    backgroundColor: color.page,
  },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  fields: { gap: space.xl },
  notices: { gap: space.md },
  start: { alignSelf: "flex-start" },
});
