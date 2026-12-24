import { useBackKey } from "../viewer/useBackKey";
import { BoardEditorScreen } from "./BoardEditorScreen";
import { BoardFrame } from "./BoardFrame";
import type { KnowledgeRoom } from "./boardTransport";
import { NotesEditorScreen } from "./NotesEditorScreen";
import { useBoard } from "./useBoard";

export type BoardPageProps = { room: KnowledgeRoom; boardId: string; onBack: () => void };

// One open board: a whiteboard or notes. Only the server knows which one a link means
export function BoardPage({ room, boardId, onBack }: BoardPageProps) {
  useBackKey(onBack);
  const open = useBoard(room, boardId);
  const page = { room, boardId, open, onBack };
  if (!open.board) return <BoardFrame {...page} />;
  return open.board.kind === "notes" ? <NotesEditorScreen {...page} /> : <BoardEditorScreen {...page} />;
}
