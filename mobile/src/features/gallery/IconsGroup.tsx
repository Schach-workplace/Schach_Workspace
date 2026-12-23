import { StyleSheet, Text, View } from "react-native";
import { iconList, icons, type IconEntry, type IconName } from "../../ui/icons";
import { color, size, space, stroke, text } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import { Part, State } from "./Show";

// The four groups of docs/mobile-design/screens/Icons.html, in its order and with its words
const DESIGN: readonly { id: string; name: string; icons: readonly (readonly [IconName, string])[] }[] = [
  {
    id: "move",
    name: "Move around",
    icons: [
      ["home", "Home"],
      ["tasks", "Tasks"],
      ["chat", "Chat"],
      ["inbox", "Inbox"],
      ["more", "More"],
      ["back", "Back"],
      ["kpis", "KPIs"],
      ["projects", "Projects"],
      ["calendar", "Calendar"],
      ["workload", "Workload"],
      ["finance", "Finance"],
      ["people", "People"],
      ["meetings", "Meetings"],
      ["goals", "Goals"],
      ["reports", "Reports"],
      ["knowledge", "Knowledge"],
      ["settings", "Settings"],
      ["signOut", "Sign out"],
    ],
  },
  {
    id: "do",
    name: "Do something",
    icons: [
      ["add", "New"],
      ["photo", "Photo"],
      ["attach", "File"],
      ["effort", "Log time"],
      ["send", "Send"],
      ["edit", "Edit"],
      ["search", "Search"],
      ["filters", "Filters"],
      ["share", "Share"],
      ["undo", "Undo"],
      ["pauseAlerts", "Pause alerts"],
      ["close", "Close"],
      ["invite", "Invite"],
      ["guestLink", "Guest link"],
      ["newMeeting", "Schedule"],
      ["repeat", "Repeats"],
      ["lock", "Lock"],
      ["retry", "Try again"],
    ],
  },
  {
    id: "status",
    name: "Status",
    icons: [
      ["todo", "To do"],
      ["inProgress", "In progress"],
      ["review", "Review"],
      ["approval", "Approval"],
      ["done", "Done"],
      ["blocked", "Blocked"],
      ["late", "Late"],
      ["priority", "High priority"],
      ["missing", "Problem"],
      ["info", "Help"],
      ["offline", "Offline"],
      ["delivered", "Delivered"],
    ],
  },
  {
    id: "calls",
    name: "Calls and sound",
    icons: [
      ["micOn", "Mic on"],
      ["micOff", "Mic off"],
      ["cameraOn", "Camera on"],
      ["cameraOff", "Camera off"],
      ["call", "Call"],
      ["leave", "Leave"],
      ["sound", "Speaker"],
      ["earpiece", "Phone earpiece"],
      ["headset", "Wired headset"],
      ["bluetooth", "Bluetooth"],
      ["speaking", "Speaking"],
      ["minimise", "Minimise"],
      ["raiseHand", "Raise hand"],
      ["myScreen", "Share screen"],
      ["captions", "Captions"],
      ["record", "Record"],
      ["notes", "My notes"],
      ["letIn", "Let in"],
    ],
  },
];

const byGroup = new Map<string, IconEntry[]>();
for (const entry of iconList) byGroup.set(entry.group, [...(byGroup.get(entry.group) ?? []), entry]);

export function IconsGroup() {
  const { scale } = useTextSize();
  // The longest single word fits also at 200%
  const width = CELL * Math.max(scale, 1);
  return (
    <>
      <Text accessibilityRole="header" style={styles.title}>
        One icon, one meaning, always with its word
      </Text>
      {DESIGN.map((group) => (
        <Part key={group.id} name={group.name}>
          <State id={`icons-${group.id}`} label={`${group.icons.length} icons`} row>
            {group.icons.map(([name, word]) => {
              const Icon = icons[name];
              return (
                <View key={name} style={[styles.cell, { width }]}>
                  <Icon size={BIG} color={color.ink} strokeWidth={stroke.icon} />
                  <Text style={styles.word}>{word}</Text>
                </View>
              );
            })}
          </State>
        </Part>
      ))}
      <Part name={`All ${iconList.length} icons of the app`}>
        {[...byGroup].map(([group, entries]) => (
          <State key={group} id={`icons-all-${group.toLowerCase().replace(/\s+/g, "-")}`} label={group}>
            {entries.map(({ name, Icon, use }) => (
              <View key={name} style={styles.line}>
                <Icon size={size.icon} color={color.ink} strokeWidth={stroke.icon} />
                <View style={styles.words}>
                  <Text style={styles.name}>{name}</Text>
                  <Text style={styles.use}>{use}</Text>
                </View>
              </View>
            ))}
          </State>
        ))}
      </Part>
    </>
  );
}

const CELL = 92; // "Knowledge" and "Bluetooth" stay in one line
const BIG = 32; // as large as in the picture

const styles = StyleSheet.create({
  title: { ...text.stateTitle, color: color.ink, paddingHorizontal: space.lg, paddingTop: space.xxl },
  cell: { alignItems: "center", gap: space.sm, alignSelf: "flex-start", paddingBottom: space.md },
  word: { ...text.value, color: color.ink, textAlign: "center" },
  line: { flexDirection: "row", alignItems: "center", gap: space.wide },
  words: { flex: 1 },
  name: { ...text.rowTitle, color: color.ink },
  use: { ...text.meta, color: color.sub },
});
