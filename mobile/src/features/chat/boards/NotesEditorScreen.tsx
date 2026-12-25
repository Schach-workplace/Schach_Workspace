// No drawing: follows Guide
// M11-T31.3: notes that a chat writes together, line by line. A line opens in a sheet; a to-do is ticked in the list.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  BLOCK_STYLES,
  BLOCK_STYLE_LABELS,
  newElementId,
  type BlockStyle,
  type BoardElement,
} from "../../../../../shared/communication/boards";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { FloatingButton } from "../../../ui/FloatingButton";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { RadioRow } from "../../../ui/RadioRow";
import { ScreenState } from "../../../ui/ScreenState";
import { Sheet } from "../../../ui/Sheet";
import { border, color, space, text } from "../../../ui/theme";
import { TextButton } from "../../../ui/TextButton";
import { Tick } from "../../../ui/Tick";
import { BoardFrame, type BoardViewProps } from "./BoardFrame";
import { ItemText } from "./ItemText";
import { showText } from "./useBoard";

const EMPTY = "Empty line";

export function NotesEditorScreen(page: BoardViewProps) {
  const { replica, editable, change } = page.open;
  const lines = replica.view().filter(({ kind }) => kind === "block");
  const [chosen, setChosen] = useState({ id: "", open: false });
  const [asking, setAsking] = useState(false);
  const at = lines.findIndex(({ id }) => id === chosen.id);
  const current = at < 0 ? undefined : lines[at];
  const closeLine = () => setChosen((last) => ({ ...last, open: false }));
  const edit = (id: string) => setChosen({ id, open: true });

  /** Without an index the line comes at the end. */
  function add(index = Number.POSITIVE_INFINITY) {
    const id = newElementId();
    // Ties of concurrent inserts and long keys are respaced (orderAt)
    if (change(() => replica.insert(id, "block", { style: "p", text: "" }, index))) edit(id);
  }
  function remove() {
    if (current) change(() => replica.remove(current.id));
    setAsking(false);
  }

  const numbers = numbersOf(lines);
  return (
    <>
      <BoardFrame
        {...page}
        floating={
          editable ? (
            <FloatingButton main={{ label: "Add a line", icon: icons.add, onPress: () => add(), testID: "notes-add" }} />
          ) : undefined
        }
      >
        {lines.length ? (
          <View style={!editable && styles.page}>
            {lines.map((line, index) => {
              const words = showText(line.data);
              const style = line.data.style ?? "p";
              if (!editable) return <LineView key={line.id} line={line} number={numbers[index]} />;
              if (style === "todo")
                return (
                  <View key={line.id} style={styles.todo}>
                    <View style={styles.tick}>
                      <Tick
                        label={words || EMPTY}
                        on={!!line.data.checked}
                        onChange={(checked) => change(() => replica.set(line.id, { checked }))}
                      />
                    </View>
                    <TextButton label="Change" spokenLabel={`Change ${words || EMPTY}`} onPress={() => edit(line.id)} />
                  </View>
                );
              return (
                <ListRow
                  key={line.id}
                  first={index === 0}
                  title={marked(words || EMPTY, style, numbers[index])}
                  second={style === "p" ? undefined : BLOCK_STYLE_LABELS[style]}
                  onPress={() => edit(line.id)}
                  testID="notes-line"
                />
              );
            })}
          </View>
        ) : (
          <ScreenState
            icon={icons.notes}
            title="These notes are empty"
            detail={editable ? "Press Add a line to begin." : "Nobody has written here yet."}
          />
        )}
      </BoardFrame>

      <Sheet open={chosen.open && !!current && editable} title="Change the line" onClose={closeLine}>
        {current ? (
          <>
            <View style={styles.form}>
              <ItemText key={current.id} element={current} replica={replica} change={change} multiline />
              <View style={styles.actions}>
                <Button label="Line below" icon={icons.add} spokenLabel="Add a line below" onPress={() => add(at + 1)} />
                <Button
                  label="Delete"
                  icon={icons.remove}
                  spokenLabel="Delete this line"
                  onPress={() => {
                    closeLine();
                    setAsking(true);
                  }}
                />
              </View>
              <Text style={styles.label}>Kind of line</Text>
            </View>
            <View accessibilityRole="radiogroup" accessibilityLabel="Kind of line">
              {BLOCK_STYLES.map((one) => (
                <RadioRow
                  key={one}
                  label={BLOCK_STYLE_LABELS[one]}
                  selected={one === (current.data.style ?? "p")}
                  onPress={() => {
                    if (one !== (current.data.style ?? "p")) change(() => replica.set(current.id, { style: one }));
                  }}
                />
              ))}
            </View>
          </>
        ) : null}
      </Sheet>

      <ConfirmSheet
        open={asking && !!current}
        title="Delete this line?"
        detail={current ? showText(current.data).trim() || EMPTY : undefined}
        confirmLabel="Delete"
        confirmIcon={icons.remove}
        danger
        final
        onConfirm={remove}
        onClose={() => setAsking(false)}
      />
    </>
  );
}

/** 1, 2, 3 for the numbered lines that stand together, 0 for the others. */
function numbersOf(lines: readonly BoardElement[]): number[] {
  const numbers: number[] = [];
  for (const { data } of lines) numbers.push(data.style === "number" ? (numbers.at(-1) ?? 0) + 1 : 0);
  return numbers;
}

function marked(words: string, style: BlockStyle, number: number): string {
  if (style === "bullet") return `• ${words}`;
  return style === "number" ? `${number}. ${words}` : words;
}

const LOOK: Partial<Record<BlockStyle, "h1" | "h2" | "h3" | "quote" | "code">> = {
  h1: "h1",
  h2: "h2",
  h3: "h3",
  quote: "quote",
  code: "code",
};

// A line for somebody who may only read
function LineView({ line, number }: { line: BoardElement; number: number }) {
  const style = line.data.style ?? "p";
  const words = showText(line.data);
  if (style === "todo") {
    const done = !!line.data.checked;
    const Box = done ? icons.done : icons.todo;
    return (
      <View accessible accessibilityLabel={`${words}, ${done ? "done" : "to do"}`} style={styles.readTodo}>
        <Box size={space.xl} color={color.ink} />
        <Text style={[styles.body, styles.wide]}>{words}</Text>
      </View>
    );
  }
  const look = LOOK[style];
  return (
    <Text accessibilityRole={look?.startsWith("h") ? "header" : undefined} style={[styles.body, look && styles[look]]}>
      {marked(words, style, number)}
    </Text>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.lg, gap: space.md, backgroundColor: color.card },
  wide: { flex: 1, minWidth: 0 },
  tick: { flex: 1, minWidth: 0, marginBottom: -border.line }, // its line lies on the line of the row
  todo: {
    flexDirection: "row",
    alignItems: "center",
    paddingRight: space.md,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  readTodo: { flexDirection: "row", alignItems: "flex-start", gap: space.near },
  body: { ...text.body, color: color.ink },
  h1: text.sheetTitle,
  h2: text.section,
  h3: text.workTitle,
  quote: { paddingLeft: space.md, borderLeftWidth: space.xs, borderLeftColor: color.line, color: color.sub },
  code: { fontFamily: "monospace" }, // the letters of the phone: only here every letter must be equally wide
  form: { paddingHorizontal: space.lg, paddingBottom: space.sm, gap: space.lg },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.near },
  label: { ...text.label, color: color.ink },
});
