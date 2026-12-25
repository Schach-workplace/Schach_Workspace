// No drawing: follows TaskDetail
// M11-T31.3: a whiteboard on a phone: a small picture of all items and a list. Each item opens in a sheet.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  BOARD_COLORS,
  BOARD_ELEMENT_LABELS,
  newElementId,
  type BoardElement,
  type BoardElementKind,
} from "../../../../../shared/communication/boards";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { FilterChip } from "../../../ui/FilterChip";
import { FloatingButton } from "../../../ui/FloatingButton";
import { icons, type AppIcon } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { MenuRow } from "../../../ui/MenuRow";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { border, color, radius, size, space, text } from "../../../ui/theme";
import { BoardFrame, type BoardViewProps } from "./BoardFrame";
import { ItemText } from "./ItemText";
import { ADDABLE, boardOverview, capital, clampCoord, elementLabel, fillOf, newItem, NUDGE, showText } from "./useBoard";

const ADD_ICON: Record<string, AppIcon> = {
  sticky: icons.notes,
  text: icons.description,
  rect: icons.checkEmpty,
  ellipse: icons.todo,
};
const MOVES = [
  { label: "Left", x: -NUDGE, y: 0 },
  { label: "Right", x: NUDGE, y: 0 },
  { label: "Up", x: 0, y: -NUDGE },
  { label: "Down", x: 0, y: NUDGE },
];

export function BoardEditorScreen(page: BoardViewProps) {
  const { replica, editable, change } = page.open;
  const elements = replica.view();
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState({ id: "", open: false });
  const [asking, setAsking] = useState(false);
  const current = elements.find(({ id }) => id === chosen.id);
  const closeItem = () => setChosen((last) => ({ ...last, open: false }));
  const kindOf = ({ kind }: BoardElement) => BOARD_ELEMENT_LABELS[kind];

  function add(kind: BoardElementKind) {
    const id = newElementId();
    if (change(() => replica.insert(id, kind, newItem(kind, elements.length)))) setChosen({ id, open: true });
    setAdding(false);
  }
  function remove() {
    if (current) change(() => replica.remove(current.id));
    setAsking(false);
  }

  return (
    <>
      <BoardFrame
        {...page}
        floating={
          editable ? (
            <FloatingButton
              main={{ label: "Add", icon: icons.add, spokenLabel: "Add to the board", onPress: () => setAdding(true), testID: "board-add" }}
            />
          ) : undefined
        }
      >
        {elements.length ? (
          <>
            <View
              accessible
              accessibilityRole="image"
              accessibilityLabel="Small picture of the board. The list below has every item."
              style={styles.overview}
            >
              {boardOverview(elements).map(({ id, style }) => (
                <View key={id} style={[styles.shape, style, chosen.open && id === chosen.id && styles.chosen]} />
              ))}
            </View>
            <SectionTitle title={`${elements.length} ${elements.length === 1 ? "item" : "items"}`} />
            {elements.map((element, index) => {
              const words = showText(element.data).trim();
              const second = [words ? kindOf(element) : "", element.data.color ? capital(element.data.color) : ""]
                .filter(Boolean)
                .join(", ");
              return (
                <ListRow
                  key={element.id}
                  first={index === 0}
                  title={words || kindOf(element)}
                  lead={<View style={[styles.colour, { backgroundColor: fillOf(element.data.color) }]} />}
                  second={second || undefined}
                  spokenLabel={[elementLabel(element), element.data.color].filter(Boolean).join(", ")}
                  onPress={editable ? () => setChosen({ id: element.id, open: true }) : undefined}
                  testID="board-item"
                />
              );
            })}
          </>
        ) : (
          <ScreenState
            icon={icons.notes}
            title="This board is empty"
            detail={editable ? "Press Add to put the first note on it." : "Nobody has written on it yet."}
          />
        )}
      </BoardFrame>

      <Sheet open={adding && editable} title="Add to the board" onClose={() => setAdding(false)}>
        {ADDABLE.map((kind) => (
          <MenuRow key={kind} icon={ADD_ICON[kind]} label={BOARD_ELEMENT_LABELS[kind]} onPress={() => add(kind)} testID={`board-add-${kind}`} />
        ))}
      </Sheet>

      <Sheet open={chosen.open && !!current && editable} title={current ? kindOf(current) : "Item"} onClose={closeItem}>
        {current ? (
          <View style={styles.form}>
            {current.kind === "line" ? null : (
              <ItemText key={current.id} element={current} replica={replica} change={change} multiline />
            )}
            <View>
              <Text style={styles.label}>Colour</Text>
              <View accessibilityRole="radiogroup" accessibilityLabel="Colour" style={styles.chips}>
                {coloursFor(current.data.color).map((one) => (
                  <FilterChip
                    key={one}
                    label={capital(one)}
                    choice="one"
                    on={one === current.data.color}
                    onPress={() => change(() => replica.set(current.id, { color: one }))}
                  />
                ))}
              </View>
            </View>
            <View>
              <Text style={styles.label}>Move</Text>
              <View style={styles.chips}>
                {MOVES.map(({ label, x, y }) => (
                  <Button
                    key={label}
                    label={label}
                    spokenLabel={`Move ${label.toLowerCase()}`}
                    onPress={() =>
                      change(() =>
                        replica.set(current.id, {
                          x: clampCoord((current.data.x ?? 0) + x),
                          y: clampCoord((current.data.y ?? 0) + y),
                        }),
                      )
                    }
                  />
                ))}
              </View>
              {/* The sheet lies over the small picture, so the new place is said here */}
              <Text accessibilityLiveRegion="polite" style={styles.place} testID="board-place">
                {placeWords(current)}
              </Text>
            </View>
            <Button
              label="Delete"
              icon={icons.remove}
              onPress={() => {
                closeItem();
                setAsking(true);
              }}
              style={styles.start}
              testID="board-item-delete"
            />
          </View>
        ) : null}
      </Sheet>

      <ConfirmSheet
        open={asking && !!current}
        title="Delete this from the board?"
        detail={current ? showText(current.data).trim() || kindOf(current) : undefined}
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

function placeWords({ data: { x = 0, y = 0, w, h } }: BoardElement): string {
  const place = `Place: ${x} across, ${y} down`;
  return w === undefined || h === undefined ? place : `${place}. Size: ${w} by ${h}`;
}

/** An item from the web can have a colour of its own. */
function coloursFor(own?: string): string[] {
  const all: string[] = [...BOARD_COLORS];
  return own && !all.includes(own) ? [...all, own] : all;
}

const styles = StyleSheet.create({
  overview: {
    aspectRatio: 2,
    margin: space.lg,
    borderRadius: radius.field,
    overflow: "hidden",
    backgroundColor: color.card,
    borderWidth: border.line,
    borderColor: color.line,
  },
  shape: { position: "absolute", minWidth: 2, minHeight: 2, borderWidth: border.line, borderColor: color.control },
  chosen: { borderWidth: border.control, borderColor: color.ink },
  colour: { width: size.icon, height: size.icon, borderRadius: radius.tick, borderWidth: border.line, borderColor: color.control },
  form: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.fields },
  label: { ...text.label, color: color.ink, marginBottom: space.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  place: { ...text.note, color: color.sub, marginTop: space.sm },
  start: { alignSelf: "flex-start" },
});
