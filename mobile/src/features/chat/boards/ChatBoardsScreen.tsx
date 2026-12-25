// No drawing: follows Knowledge
// M11-T31.2: the files, whiteboards and notes of one chat, as a page over the conversation. One board opens in the same page.
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { BOARD_LIMITS } from "../../../../../shared/communication/boards";
import { client } from "../../../client";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { FloatingButton } from "../../../ui/FloatingButton";
import { icons } from "../../../ui/icons";
import { Screen } from "../../../ui/Screen";
import { space } from "../../../ui/theme";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useBackKey } from "../viewer/useBackKey";
import { BoardPage } from "./BoardPage";
import { BoardsPart } from "./BoardsPart";
import { knowledgeTransport, phoneDownload, phoneShare, type KnowledgeRoom } from "./boardTransport";
import { FilesPart } from "./FilesPart";
import { useBoardList } from "./useRoomKnowledge";

type Part = "files" | "boards";
const PARTS: { value: Part; label: string }[] = [
  { value: "files", label: "Files" },
  { value: "boards", label: "Boards and notes" },
];

export type ChatBoardsScreenProps = {
  conversationId: string;
  name: string; // of the chat
  boardId?: string; // opens this board at once: the card of a link in a message
  onBack: () => void;
};

export function ChatBoardsScreen({ conversationId, name, boardId = "", onBack }: ChatBoardsScreenProps) {
  const { company, session } = useWorkspace();
  const userId = session?.user.id ?? "";
  const room = useMemo<KnowledgeRoom>(
    () => ({
      companyId: company,
      userId,
      conversationId,
      origin: client.endpoint,
      transport: knowledgeTransport(company),
      download: phoneDownload(company),
      share: phoneShare,
    }),
    [company, userId, conversationId],
  );
  const [openId, setOpenId] = useState(boardId);
  // Both stay while a board is open: back leads to the same list, and a list that this person lost says so
  const [part, setPart] = useState<Part>("files");
  const boards = useBoardList(room, part === "boards" && !openId);
  return (
    <View accessibilityViewIsModal style={styles.over}>
      {openId ? (
        // The board of a link was opened from the chat, so back goes there again
        <BoardPage key={openId} room={room} boardId={openId} onBack={openId === boardId ? onBack : () => setOpenId("")} />
      ) : (
        <Lists room={room} name={name} part={part} onPart={setPart} boards={boards} onBoard={setOpenId} onBack={onBack} />
      )}
    </View>
  );
}

type ListsProps = {
  room: KnowledgeRoom;
  name: string;
  part: Part;
  onPart: (part: Part) => void;
  boards: ReturnType<typeof useBoardList>;
  onBoard: (id: string) => void;
  onBack: () => void;
};

function Lists({ room, name, part, onPart, boards, onBoard, onBack }: ListsProps) {
  useBackKey(onBack);
  const [making, setMaking] = useState(false);
  const mayMake =
    part === "boards" && boards.permissions.edit && (boards.boards?.length ?? 0) < BOARD_LIMITS.boardsPerRoom;
  return (
    <Screen
      title="Files and boards"
      topBar={{ subtitle: name, onBack, backLabel: "Back to chat" }}
      floating={
        mayMake ? (
          <FloatingButton
            main={{
              label: "New",
              icon: icons.add,
              spokenLabel: "New board or notes",
              onPress: () => setMaking(true),
              testID: "boards-new",
            }}
          />
        ) : undefined
      }
      testID="chat-boards"
    >
      <View style={styles.parts}>
        <ChoiceSwitch label="Files or boards" options={PARTS} value={part} onChange={onPart} />
      </View>
      {part === "files" ? (
        <FilesPart room={room} />
      ) : (
        <BoardsPart list={boards} making={making && mayMake} onMade={() => setMaking(false)} onOpen={onBoard} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  over: { ...StyleSheet.absoluteFill },
  parts: { padding: space.lg },
});
