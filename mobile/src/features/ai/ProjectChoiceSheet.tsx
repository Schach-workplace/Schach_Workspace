// M3-T05.4 (D-AI-02): ask about all your work or about one project.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { RadioRow } from "../../ui/RadioRow";
import { SearchField } from "../../ui/SearchField";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";

export const ALL_WORK = "All my work";

export type ProjectChoiceSheetProps = {
  open: boolean;
  projects?: readonly { id: string; name: string }[]; // undefined: not read yet
  failed?: boolean; // the list did not come
  onRetry: () => void;
  value: string; // the ID of the project, "" for all the work
  allWork: boolean; // the server can answer about all the work
  startsNew: boolean; // there is a talk, and a new choice ends it
  onChoose: (projectId: string) => void;
  onClose: () => void;
};

export function ProjectChoiceSheet({ open, onClose, ...list }: ProjectChoiceSheetProps) {
  return (
    <Sheet open={open} title="Ask about" onClose={onClose}>
      <ProjectList {...list} />
    </Sheet>
  );
}

const SEARCH_FROM = 7; // fewer projects are seen at a glance
const SHOWN = 60; // nobody reads a longer list: search instead

const plain = (words: string) => words.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

// Its own part, so that the search is empty when the sheet opens again
function ProjectList({
  projects,
  failed = false,
  onRetry,
  value,
  allWork,
  startsNew,
  onChoose,
}: Omit<ProjectChoiceSheetProps, "open" | "onClose">) {
  const [search, setSearch] = useState("");
  const words = plain(search);
  const found = (projects ?? []).filter(({ name }) => plain(name).includes(words));
  const shown = found.slice(0, SHOWN);
  return (
    <View>
      {startsNew ? <Text style={styles.note}>Another choice starts a new chat.</Text> : null}
      {projects && projects.length >= SEARCH_FROM ? (
        <View style={styles.search}>
          <SearchField label="Find a project" value={search} onChange={setSearch} />
        </View>
      ) : null}
      <View accessibilityRole="radiogroup">
        {allWork && !words ? <RadioRow label={ALL_WORK} selected={!value} onPress={() => onChoose("")} /> : null}
        {shown.map(({ id, name }) => (
          <RadioRow key={id} label={name} selected={id === value} onPress={() => onChoose(id)} />
        ))}
      </View>
      {projects ? (
        <View accessibilityLiveRegion="polite" collapsable={false}>
          {!projects.length ? <Text style={styles.note}>You have no projects yet.</Text> : null}
          {projects.length && !found.length ? (
            <Text style={styles.note}>No project found. Try a shorter name.</Text>
          ) : null}
          {found.length > shown.length ? (
            <Text style={styles.note}>
              {`${shown.length} of ${found.length} projects. Write a name to find the others.`}
            </Text>
          ) : null}
        </View>
      ) : failed ? (
        <View style={styles.notice}>
          <Notice
            kind="red"
            text="Your projects did not load."
            action={{ label: "Try again", spokenLabel: "Load the projects again", onPress: onRetry }}
          />
        </View>
      ) : (
        <Loading label="Loading your projects" />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: space.lg, paddingBottom: space.md },
  note: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingVertical: space.md },
  notice: { padding: space.lg },
});
