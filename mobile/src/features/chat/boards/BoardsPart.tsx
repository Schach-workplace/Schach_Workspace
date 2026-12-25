// M11-T31.2: the whiteboards and notes of a chat, and the sheet for a new one.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { BOARD_LIMITS, type Board, type BoardKind } from "../../../../../shared/communication/boards";
import { Button } from "../../../ui/Button";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { Field } from "../../../ui/Field";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { Sheet } from "../../../ui/Sheet";
import { space } from "../../../ui/theme";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { dayWords } from "../logic/chatTime";
import { KnowledgeState } from "./KnowledgeState";
import type { useBoardList } from "./useRoomKnowledge";

const KINDS: { value: BoardKind; label: string }[] = [
  { value: "board", label: "Whiteboard" },
  { value: "notes", label: "Notes" },
];

export type BoardsPartProps = {
  list: ReturnType<typeof useBoardList>;
  making: boolean; // the sheet for a new one is open
  onMade: () => void; // it closed
  onOpen: (boardId: string) => void;
};

export function BoardsPart({ list, making, onMade, onOpen }: BoardsPartProps) {
  const { work } = useWorkspace();
  const { boards, permissions, problem, creating } = list;
  const [kind, setKind] = useState<BoardKind>("board");
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [now] = useState(() => new Date());

  if (!boards) {
    if (problem) return <KnowledgeState problem={problem} what="The boards" onRetry={list.retry} />;
    return <Loading label="Loading the boards" />;
  }

  const full = boards.length >= BOARD_LIMITS.boardsPerRoom;
  const secondOf = (board: Board) =>
    [
      board.kind === "notes" ? "Notes" : "Whiteboard",
      `${board.elementCount} ${board.elementCount === 1 ? "item" : "items"}`,
      work?.people.find(({ id }) => id === (board.updatedBy || board.createdBy))?.name,
      dayWords(board.updatedAt, now),
    ]
      .filter(Boolean)
      .join(", ");

  async function create() {
    setError("");
    const made = await list.create(kind, title);
    if (!made) return;
    if ("problem" in made) return setError(made.problem);
    setTitle("");
    onMade();
    onOpen(made.board.id);
  }

  return (
    <>
      {problem || !permissions.edit || full ? (
        <View style={styles.notice}>
          {problem ? (
            <Notice kind="red" text={problem.text} action={{ label: "Try again", onPress: list.retry }} />
          ) : !permissions.edit ? (
            <Notice kind="grey" icon={icons.lock} text="Only read. You can open the boards here, but not make a new one." />
          ) : (
            <Notice
              kind="grey"
              icon={icons.info}
              text={`This chat has ${BOARD_LIMITS.boardsPerRoom} boards, and that is the limit. Delete one to make a new one.`}
            />
          )}
        </View>
      ) : null}
      {boards.length ? (
        boards.map((board, index) => (
          <ListRow
            key={board.id}
            first={index === 0}
            title={board.title}
            lead={<IconBox icon={board.kind === "notes" ? icons.notes : icons.picture} />}
            second={secondOf(board)}
            spokenLabel={`${board.title}, ${secondOf(board)}`}
            onPress={() => onOpen(board.id)}
            testID="chat-board"
          />
        ))
      ) : (
        <ScreenState
          icon={icons.notes}
          title="No boards or notes yet"
          detail={
            permissions.edit
              ? "Press New to draw or write together with this chat."
              : "When somebody makes one, you can read it here."
          }
        />
      )}
      <Sheet
        open={making}
        title="New board or notes"
        onClose={onMade}
        busy={creating}
        error={error || undefined}
        actions={
          <Button
            kind="primary"
            label="Create"
            icon={icons.check}
            busy={creating}
            busyLabel="Creating…"
            onPress={() => void create()}
            testID="board-create"
          />
        }
      >
        <View style={styles.form}>
          <ChoiceSwitch label="Kind" options={KINDS} value={kind} onChange={setKind} />
          <Field
            label="Title"
            required
            value={title}
            maxLength={BOARD_LIMITS.titleRunes}
            onChangeText={(words) => {
              setTitle(words);
              setError("");
            }}
            testID="board-title"
          />
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  notice: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  form: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.fields },
});
