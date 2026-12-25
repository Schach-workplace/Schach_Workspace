// No drawing: follows ChatFile
// M11-T31.4: the cards under a message with a link to a file, a board or a saved file of a board.
// A link gives no right: the server is asked with the access of the person who reads.
import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { BOARD_LINK_DENIED_TEXT, type BoardTransport } from "../../../../../shared/communication/boards";
import {
  LINK_DENIED_TEXT,
  findKnowledgeLinks,
  type KnowledgeLinkTarget,
} from "../../../../../shared/communication/channelFiles";
import { client } from "../../../client";
import { FileRow } from "../../../ui/FileRow";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { border, color, radius, space } from "../../../ui/theme";
import { knowledgeTransport, phoneDownload, type KnowledgeDownload } from "./boardTransport";
import { useLinkedFile, useOpenFile } from "./useRoomKnowledge";

type BoardTarget = { conversationId: string; boardId: string };

export type LinkCardsProps = {
  body: string; // of the message
  companyId: string;
  canOpenConversation: (conversationId: string) => boolean; // it is in the reader's list
  onOpenBoard: (target: BoardTarget) => void;
};

const keyOf = (link: KnowledgeLinkTarget) => JSON.stringify(link);

export function LinkCards({ body, companyId, canOpenConversation, onOpenBoard }: LinkCardsProps) {
  const links = useMemo(() => (body ? findKnowledgeLinks(body, client.endpoint, companyId) : []), [body, companyId]);
  const transport = useMemo(() => knowledgeTransport(companyId), [companyId]);
  const download = useMemo(() => phoneDownload(companyId), [companyId]);
  if (!links.length) return null;
  return (
    <View style={styles.cards}>
      {links.map((link) => (
        <View key={keyOf(link)} testID="link-card" style={styles.card}>
          {link.kind === "file" ? (
            <LinkedFileCard target={link} transport={transport} download={download} />
          ) : !canOpenConversation(link.conversationId) ? (
            <Notice kind="grey" icon={icons.lock} text={BOARD_LINK_DENIED_TEXT} />
          ) : link.kind === "export" ? (
            <>
              <SavedFileCard target={link} download={download} />
              <BoardCard target={link} onOpen={onOpenBoard} />
            </>
          ) : (
            <BoardCard target={link} onOpen={onOpenBoard} />
          )}
        </View>
      ))}
    </View>
  );
}

function BoardCard({ target: { conversationId, boardId }, onOpen }: { target: BoardTarget; onOpen: (target: BoardTarget) => void }) {
  return (
    <FileRow
      name="Board"
      type="Whiteboard or notes"
      onPress={() => onOpen({ conversationId, boardId })}
      spokenLabel="Board. Open"
      testID="link-board"
    />
  );
}

type FileTarget = Extract<KnowledgeLinkTarget, { kind: "file" }>;

function LinkedFileCard({ target, transport, download }: { target: FileTarget; transport: BoardTransport; download: KnowledgeDownload }) {
  const { conversationId, mediaId } = target;
  const { file: found, retry } = useLinkedFile(transport, conversationId, mediaId);
  const { opening, openFile } = useOpenFile(download);
  const say = useMessage();
  if (!found) return <Loading label="Checking your access" />;
  if (found.state === "denied") return <Notice kind="grey" icon={icons.lock} text={LINK_DENIED_TEXT} />;
  if (found.state === "error")
    return <Notice kind="red" text={found.message} action={{ label: "Try again", onPress: retry }} />;
  const { file } = found;
  const unavailable = file.state === "unavailable";
  async function open() {
    if (opening) return;
    const failure = await openFile(file.conversationId || conversationId, { ...file, id: file.id || mediaId });
    if (failure) say({ kind: "failed", title: "The file did not open", detail: failure });
  }
  return (
    <FileRow
      name={file.fileName}
      type={file.mimeType}
      size={file.size}
      state={unavailable ? "unavailable" : "ready"}
      onPress={unavailable ? undefined : () => void open()}
      testID="link-file"
    />
  );
}

type ExportTarget = Extract<KnowledgeLinkTarget, { kind: "export" }>;

function SavedFileCard({ target, download }: { target: ExportTarget; download: KnowledgeDownload }) {
  const { opening, openExport } = useOpenFile(download);
  const say = useMessage();
  const { conversationId, boardId, exportId } = target;
  async function open() {
    if (opening) return;
    // The link has no file name
    const failure = await openExport(conversationId, boardId, { id: exportId, fileName: `board-export-${exportId}` });
    if (failure) say({ kind: "failed", title: "The file did not open", detail: failure });
  }
  return <FileRow name="Saved file of a board" type="File" onPress={() => void open()} testID="link-export" />;
}

const styles = StyleSheet.create({
  cards: { gap: space.sm, marginTop: space.sm },
  card: {
    overflow: "hidden",
    borderRadius: radius.field,
    borderWidth: border.line,
    borderColor: color.line,
    backgroundColor: color.card,
  },
});
