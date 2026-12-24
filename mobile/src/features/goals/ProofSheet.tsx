// M6-T03.3: choose a proof for a result: a task, a comment on a task, a chat message or a saved report. The server
// lists only what this person may open, and it is read once more before it is used.
import { useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import type { GoalEvidenceInput } from "../../../../shared/goals/types";
import { useExecutionRead } from "../../execution";
import { Button } from "../../ui/Button";
import { icons, type AppIcon } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { Notice } from "../../ui/Notice";
import { SearchField } from "../../ui/SearchField";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { border, color, space, text } from "../../ui/theme";
import { proofPath } from "./useUpdateResult";

type Kind = GoalEvidenceInput["kind"];
type Option = { sourceId: string; label: string };
export type ProofPreview = GoalEvidenceInput & { label: string; excerpt: string };

const KINDS: { kind: Kind; icon: AppIcon; label: string; detail: string; title: string; empty: string }[] = [
  { kind: "task", icon: icons.tasks, label: "Task", detail: "A task that shows the result", title: "Choose a task", empty: "There is no task that you can use." },
  { kind: "task_comment", icon: icons.message, label: "Comment", detail: "What somebody wrote on a task", title: "Choose a comment", empty: "This task has no comments." },
  { kind: "message", icon: icons.chat, label: "Message", detail: "A message from one of your chats", title: "Choose a message", empty: "This chat has no messages." },
  { kind: "report_snapshot", icon: icons.reports, label: "Report", detail: "One of your saved reports", title: "Choose a report", empty: "You have no saved reports." },
];
const PARENT: Partial<Record<Kind, { title: string; empty: string }>> = {
  task_comment: { title: "Choose the task", empty: "There is no task that you can use." },
  message: { title: "Choose the chat", empty: "You have no chats." },
};
const SEARCH_FROM = 8; // shorter lists need no search

export type ProofSheetProps = {
  open: boolean;
  goalId: string;
  onChoose: (proof: GoalEvidenceInput) => void;
  onClose: () => void;
};

export function ProofSheet({ open, goalId, onChoose, onClose }: ProofSheetProps) {
  const [kind, setKind] = useState<Kind | null>(null);
  const [parent, setParent] = useState("");
  const [chosen, setChosen] = useState("");
  const [search, setSearch] = useState("");
  // Each time it opens it starts at the beginning
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setKind(null);
      setParent("");
      setChosen("");
      setSearch("");
    }
  }

  const step = kind ? PARENT[kind] : undefined;
  const choosingParent = !!step && !parent;
  const parents = useExecutionRead<{ options?: Option[]; conversations?: { id: string; title: string }[] }>(
    kind === "message" ? "/conversations" : `/goals/${goalId}/evidence-options?kind=task`,
    open && choosingParent,
  );
  const options = useExecutionRead<{ options: Option[] }>(
    `/goals/${goalId}/evidence-options?${new URLSearchParams({ kind: kind ?? "task", parentId: parent })}`,
    open && !!kind && !choosingParent,
  );
  const preview = useExecutionRead<ProofPreview>(
    proofPath(goalId, { kind: kind ?? "task", sourceId: chosen, parentId: parent }),
    open && !!kind && !!chosen,
  );

  const look = KINDS.find((one) => one.kind === kind);
  const read = choosingParent ? parents : options;
  const rows: Option[] = choosingParent
    ? (parents.data?.options ??
      parents.data?.conversations?.map((one) => ({ sourceId: one.id, label: one.title })) ??
      [])
    : (options.data?.options ?? []);
  const wanted = search.trim().toLowerCase();
  const found = wanted ? rows.filter(({ label }) => label.toLowerCase().includes(wanted)) : rows;

  function back() {
    setSearch("");
    if (chosen) setChosen("");
    else if (parent) setParent("");
    else setKind(null);
  }

  const title = !look ? "Add proof" : chosen ? "Use this as proof?" : choosingParent ? step.title : look.title;
  return (
    <Sheet
      open={open}
      title={title}
      onClose={onClose}
      scroll={!look || !!chosen}
      actions={
        chosen && preview.data ? (
          <Button
            kind="primary"
            label="Use as proof"
            icon={icons.check}
            testID="proof-use"
            onPress={() => {
              const { data } = preview;
              if (!data) return;
              onChoose({
                kind: data.kind,
                sourceId: data.sourceId,
                parentId: data.parentId,
                revision: data.revision,
                contentHash: data.contentHash,
              });
              onClose();
            }}
          />
        ) : undefined
      }
    >
      {!look ? (
        <View testID="proof-kinds">
          {KINDS.map((one) => (
            <MenuRow
              key={one.kind}
              icon={one.icon}
              label={one.label}
              detail={one.detail}
              testID={`proof-kind-${one.kind}`}
              onPress={() => setKind(one.kind)}
            />
          ))}
        </View>
      ) : (
        <>
          <View style={styles.back}>
            <TextButton label="Back" spokenLabel="Back, choose something else" icon={icons.back} onPress={back} />
          </View>
          {chosen ? (
            <View style={styles.preview}>
              {preview.data ? (
                <>
                  <Text style={styles.name}>{preview.data.label}</Text>
                  {preview.data.excerpt ? <Text style={styles.words}>{preview.data.excerpt}</Text> : null}
                  <Notice text="Your reason is for everybody who can see the goal. Only people with access can open the proof." />
                </>
              ) : (
                <Problem read={preview} loading="Opening it" />
              )}
            </View>
          ) : read.data ? (
            <>
              {rows.length > SEARCH_FROM ? (
                <View style={styles.search}>
                  <SearchField label="Find by name" value={search} onChange={setSearch} />
                </View>
              ) : null}
              <FlatList
                style={styles.list}
                keyboardShouldPersistTaps="handled"
                data={found}
                keyExtractor={(one) => one.sourceId}
                initialNumToRender={12}
                renderItem={({ item }) => (
                  <ListRow
                    title={item.label}
                    testID="proof-option"
                    onPress={() => {
                      setSearch("");
                      if (choosingParent) setParent(item.sourceId);
                      else setChosen(item.sourceId);
                    }}
                  />
                )}
                ListEmptyComponent={
                  <Text style={styles.empty}>
                    {wanted ? "Nothing with this name." : choosingParent ? step.empty : look.empty}
                  </Text>
                }
              />
            </>
          ) : (
            <View style={styles.preview}>
              <Problem read={read} loading="Loading the list" />
            </View>
          )}
        </>
      )}
    </Sheet>
  );
}

type Read = { denied?: boolean; error?: string; retry: () => void };

function Problem({ read, loading }: { read: Read; loading: string }) {
  if (read.denied) return <Notice text="This is not available for you." />;
  if (read.error)
    return <Notice kind="red" text="It did not load. Check your connection." action={{ label: "Try again", onPress: read.retry }} />;
  return <Loading label={loading} />;
}

const styles = StyleSheet.create({
  back: { paddingHorizontal: space.lg, alignItems: "flex-start" },
  search: { paddingHorizontal: space.lg, paddingBottom: space.md },
  list: { flexGrow: 0, flexShrink: 1, borderTopWidth: border.line, borderTopColor: color.line },
  preview: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md },
  name: { ...text.rowTitle, color: color.ink },
  words: { ...text.longText, color: color.ink },
  empty: { ...text.note, color: color.sub, padding: space.lg },
});
