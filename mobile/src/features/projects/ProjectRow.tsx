import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Meta } from "../../ui/Meta";
import { ProgressBar } from "../../ui/ProgressBar";
import { statusLook, type StatusName } from "../../ui/StatusBox";
import { StatusWord } from "../../ui/StatusWord";
import { border, color, size, space, stroke, text, tone } from "../../ui/theme";
import { formatWorkDate } from "../../workDates";
import type { ProjectProgress } from "./projectProgress";
import type { ProjectEntry } from "./useProjects";

export type ProjectRowProps = {
  entry: ProjectEntry;
  progress?: ProjectProgress; // absent: not every task is known, so the row says nothing about it
  open: boolean;
  first: boolean;
  onToggle: () => void;
  onOpenProject: () => void;
};

const STATUS: Record<string, StatusName> = {
  active: "active",
  on_hold: "onHold",
  completed: "completed",
  archived: "archived",
};
const BAR_WIDTH = 230; // the longest bar in the design, also on a wide phone

// One project. A tap opens the facts and the button under it.
export function ProjectRow({ entry, progress, open, first, onToggle, onOpenProject }: ProjectRowProps) {
  const { project, owner, department } = entry;
  const name = project.name.trim();
  const status = STATUS[project.status];
  const special = status === "active" ? undefined : status;
  const Arrow = open ? icons.collapse : icons.expand;
  const spoken = [name, special && statusLook[special].label, progress?.words, open ? "details open" : "details closed"];
  return (
    <View>
      <ListRow
        title={name}
        first={first}
        lead={<IconBox icon={icons.projects} />}
        second={
          progress || special ? (
            <View style={styles.second}>
              {progress && progress.percent !== null ? (
                <View style={styles.bar}>
                  <ProgressBar decorative value={progress.percent} max={100} spokenLabel={name} />
                </View>
              ) : null}
              {progress ? (
                <Text style={[styles.words, progress.trouble && styles.trouble]}>{progress.words}</Text>
              ) : null}
              {special ? <StatusWord of={special} withIcon /> : null}
            </View>
          ) : undefined
        }
        trail={<Arrow size={size.fieldIcon} color={color.ink} strokeWidth={stroke.icon} />}
        spokenLabel={spoken.filter(Boolean).join(", ")}
        onPress={onToggle}
        testID="project-row"
      />
      {open ? (
        <View style={styles.open}>
          {status === "active" ? <StatusWord of="active" withIcon /> : null}
          <Meta icon={icons.date}>
            {project.dueDate ? `Ends ${formatWorkDate(project.dueDate)}` : "No end date"}
          </Meta>
          {owner ? <Meta icon={icons.person}>{`Owner: ${owner}`}</Meta> : null}
          {department ? <Meta icon={icons.place}>{`Department: ${department}`}</Meta> : null}
          <Button
            label="Open project"
            spokenLabel={`Open project ${name}`}
            kind="dark"
            icon={icons.next}
            iconAfter
            onPress={onOpenProject}
            style={styles.button}
            testID="project-open"
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  second: { width: "100%", paddingTop: space.xxs, gap: space.snug },
  bar: { maxWidth: BAR_WIDTH },
  words: { ...text.metaSemi, color: color.sub },
  trouble: { color: tone.red[0] },
  open: {
    marginTop: -border.line, // covers the line under the row: both are one block
    paddingLeft: space.lg + size.iconBox + space.md, // under the name
    paddingRight: space.lg,
    paddingBottom: space.wide,
    gap: space.snug,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  button: { marginTop: space.sm },
});
