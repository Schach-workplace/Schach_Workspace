// M11-T31.3: what a whiteboard and notes have in common: title, saving line, what went wrong, share, saved files, delete.
import { useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { canDeleteExport, type BoardExport } from "../../../../../shared/communication/boards";
import { formatFileSize } from "../../../../../shared/communication/channelFiles";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { FileRow } from "../../../ui/FileRow";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { Screen } from "../../../ui/Screen";
import { ScreenState } from "../../../ui/ScreenState";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import { dayWords } from "../logic/chatTime";
import { LINK_SHARED, SHARE_FAILED, shareLinkTo, type KnowledgeRoom } from "./boardTransport";
import { boardNote, boardSaving, SAVING_WORDS, type BoardNote, type OpenBoard } from "./useBoard";
import { useBoardExports, useOpenFile } from "./useRoomKnowledge";

export type BoardViewProps = { room: KnowledgeRoom; boardId: string; open: OpenBoard; onBack: () => void };
export type BoardFrameProps = BoardViewProps & { floating?: ReactNode; children?: ReactNode };

type Menu = "menu" | "files" | "file";

export function BoardFrame({ room, boardId, open, onBack, floating, children }: BoardFrameProps) {
  const { conversationId, userId } = room;
  const { replica, board, denied, deletable, deleting } = open;
  const say = useMessage();
  const saved = useBoardExports(room, boardId, replica);
  const { openExport } = useOpenFile(room.download);
  const [menu, setMenu] = useState<{ page: Menu; open: boolean }>({ page: "menu", open: false });
  const [file, setFile] = useState<BoardExport | null>(null);
  const [asking, setAsking] = useState<"board" | "file" | null>(null);
  const [now] = useState(() => new Date());

  const note = boardNote(replica, open.localError);
  const show = (page: Menu) => setMenu({ page, open: true });
  const closeMenu = () => setMenu((last) => ({ ...last, open: false }));
  const thing = board?.kind === "notes" ? "notes" : "board";

  async function share(exportId?: string) {
    closeMenu();
    const target = { conversationId, boardId };
    const shared = await shareLinkTo(room, exportId ? { kind: "export", ...target, exportId } : { kind: "board", ...target });
    if (shared) say({ kind: "info", title: "Link to share", detail: LINK_SHARED });
    else say({ kind: "failed", title: "Link not shared", detail: SHARE_FAILED });
  }
  async function openFile(one: BoardExport) {
    closeMenu();
    say({ kind: "working", title: "Opening the file", detail: one.fileName });
    const failure = await openExport(conversationId, boardId, one);
    if (failure) say({ kind: "failed", title: "The file did not open", detail: failure });
  }
  async function deleteBoard() {
    const gone = await open.remove();
    setAsking(null);
    if (!gone) return;
    say({ kind: "done", title: thing === "notes" ? "Notes deleted" : "Board deleted" });
    onBack();
  }
  async function deleteFile() {
    if (file) await saved.remove(file);
    setAsking(null);
    show("files");
  }

  return (
    <>
      <Screen
        title={board?.title ?? "Board"}
        topBar={{
          subtitle: SAVING_WORDS[boardSaving(replica)],
          onBack,
          backLabel: "Back",
          actions: board
            ? [{ icon: icons.moreActions, label: "More", onPress: () => show("menu"), testID: "board-more" }]
            : undefined,
        }}
        floating={floating}
        testID="board-page"
      >
        {board ? (
          <>
            {note ? <NoteCard note={note} open={open} /> : null}
            {children}
          </>
        ) : denied ? (
          <ScreenState
            icon={icons.lock}
            title="This board is not available"
            detail="It was deleted, or you may not see it any more."
          />
        ) : replica.state === "offline" ? (
          <ScreenState
            icon={icons.offline}
            title="Boards need internet"
            detail="Check your connection, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: open.retry }}
          />
        ) : replica.error ? (
          <ScreenState
            icon={icons.failed}
            title="The board did not load"
            detail={replica.error}
            action={{ label: "Try again", icon: icons.retry, onPress: open.retry }}
          />
        ) : (
          <Loading label="Loading the board" />
        )}
      </Screen>

      <Sheet
        open={menu.open && !!board}
        title={menu.page === "menu" ? "More" : menu.page === "files" ? "Save as a file" : (file?.fileName ?? "File")}
        onClose={closeMenu}
        error={(menu.page === "files" && saved.error) || undefined}
      >
        {menu.page === "menu" ? (
          <>
            <MenuRow
              icon={icons.share}
              label="Share link"
              detail="Only people of this chat can open it"
              onPress={() => void share()}
              testID="board-share"
            />
            {replica.permissions.export || saved.exports.length ? (
              <MenuRow
                icon={icons.save}
                label="Save as a file"
                detail={saved.exports.length ? `Saved files: ${saved.exports.length}` : undefined}
                onPress={() => show("files")}
                testID="board-files"
              />
            ) : null}
            {deletable ? (
              <MenuRow
                icon={icons.remove}
                label={`Delete ${thing}`}
                danger
                onPress={() => {
                  closeMenu();
                  setAsking("board");
                }}
                testID="board-delete"
              />
            ) : null}
          </>
        ) : menu.page === "files" ? (
          <>
            {saved.busy === "json" || saved.busy === "markdown" ? (
              <Loading label="Saving the file" />
            ) : replica.permissions.export ? (
              <>
                <MenuRow
                  icon={icons.document}
                  label="Save as text"
                  detail="To read, and for other apps (Markdown)"
                  onPress={() => void saved.create("markdown")}
                  testID="board-save-text"
                />
                <MenuRow
                  icon={icons.save}
                  label="Save all data"
                  detail="With places and colours (JSON)"
                  onPress={() => void saved.create("json")}
                  testID="board-save-data"
                />
              </>
            ) : null}
            {saved.exports.map((one) => (
              <FileRow
                key={one.id}
                name={one.fileName}
                type={one.format === "json" ? "JSON" : "Text"}
                size={[formatFileSize(one.size), dayWords(one.createdAt, now)].filter(Boolean).join(", ")}
                state={one.state === "unavailable" ? "unavailable" : "ready"}
                onPress={() => {
                  setFile(one);
                  show("file");
                }}
              />
            ))}
          </>
        ) : file ? (
          <>
            {file.state === "unavailable" ? null : (
              <MenuRow icon={icons.document} label="Open" onPress={() => void openFile(file)} />
            )}
            <MenuRow icon={icons.share} label="Share link" onPress={() => void share(file.id)} />
            {canDeleteExport(file, replica.permissions, userId) ? (
              <MenuRow
                icon={icons.remove}
                label="Delete file"
                danger
                onPress={() => {
                  closeMenu();
                  setAsking("file");
                }}
              />
            ) : null}
          </>
        ) : null}
      </Sheet>

      <ConfirmSheet
        open={asking === "board"}
        title={thing === "notes" ? "Delete these notes?" : "Delete this board?"}
        detail="It is deleted for everyone in this chat. Its saved files are deleted too."
        confirmLabel={`Delete ${thing}`}
        confirmIcon={icons.remove}
        danger
        final
        busy={deleting}
        busyLabel="Deleting…"
        onConfirm={() => void deleteBoard()}
        onClose={() => setAsking(null)}
      />
      <ConfirmSheet
        open={asking === "file"}
        title="Delete this file?"
        detail={file ? `${file.fileName} is deleted for everyone. The ${thing} stays.` : undefined}
        confirmLabel="Delete file"
        confirmIcon={icons.remove}
        danger
        final
        busy={saved.busy === "delete"}
        busyLabel="Deleting…"
        onConfirm={() => void deleteFile()}
        onClose={() => setAsking(null)}
      />
    </>
  );
}

// The text that was not saved is shown here, so that nothing typed is lost without a word
function NoteCard({ note, open }: { note: BoardNote; open: OpenBoard }) {
  const { replica, change, clearError } = open;
  const dismiss = () => {
    clearError();
    replica.dismissConflict();
  };
  return (
    <View testID="board-note" style={styles.note}>
      {note.kind === "readOnly" ? (
        <Notice kind="grey" icon={icons.lock} text={note.text} />
      ) : (
        <Notice
          kind="red"
          text={note.text}
          action={note.kind === "twoVersions" ? undefined : { label: "OK", spokenLabel: "OK, I have read it", onPress: dismiss }}
        />
      )}
      {note.mine ? (
        <View>
          <Text style={styles.label}>Your text</Text>
          <Text selectable style={styles.mine}>
            {note.mine}
          </Text>
        </View>
      ) : null}
      {note.kind === "twoVersions" ? (
        <View style={styles.choices}>
          <Button label="Use mine" onPress={() => change(() => replica.keepMine())} testID="board-use-mine" />
          <Button label="Use the other one" onPress={dismiss} testID="board-use-other" />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  note: { padding: space.lg, gap: space.md },
  label: { ...text.label, color: color.ink },
  mine: { ...text.body, color: color.ink },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: space.near },
});
