// M11-T31.1, from src/KnowledgeTabs.tsx: the shared files of a chat, its boards and notes, the saved files of a board,
// and a file behind a link in a message.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  boardExportDownloadPath,
  boardExportPath,
  boardExportsPath,
  boardTitleProblem,
  boardsPath,
  newBoardKey,
  type Board,
  type BoardExport,
  type BoardKind,
  type BoardPermissions,
  type BoardReplica,
  type BoardTransport,
} from "../../../../../shared/communication/boards";
import {
  channelFileDownloadPath,
  channelFilesPath,
  channelFilesStore,
  resolveFileLink,
  type ChannelFile,
  type ChannelFilesPage,
  type LinkedFile,
} from "../../../../../shared/communication/channelFiles";
import { isRefused, notAvailableText } from "../../shell/accessRule";
import { jsonGet, refusal, type KnowledgeAnswer, type KnowledgeDownload, type KnowledgeRoom } from "./boardTransport";
import { useLive } from "./useBoard";

// gone: it was shown before and this person may not see it any more. unsupported: a server without this part
export type KnowledgeProblem = { kind: "gone" | "denied" | "offline" | "failed" | "unsupported"; text: string };

interface FilesState {
  key: string;
  page?: ChannelFilesPage;
  loading: boolean;
  problem: KnowledgeProblem | null;
}
const start = (key: string): FilesState => ({ key, page: channelFilesStore.get(key), loading: true, problem: null });

export function useRoomFiles({ origin, companyId, userId, conversationId, transport }: KnowledgeRoom) {
  const key = channelFilesStore.key(origin, companyId, userId, conversationId);
  const [state, setState] = useState(() => start(key));
  const [attempt, setAttempt] = useState(0);
  if (state.key !== key) setState(start(key));
  const live = useLive();
  const failed = useCallback(
    (answer: KnowledgeAnswer) => {
      // Files were shown here before: the room is gone for this person, not the feature.
      const shown = !!channelFilesStore.get(key);
      const refused = isRefused(answer);
      if (refused) channelFilesStore.clear();
      const problem: KnowledgeProblem =
        refused && shown
          ? { kind: "gone", text: notAvailableText }
          : answer.status === 404
            ? { kind: "unsupported", text: "Not available: this server does not offer the files of this conversation." }
            : answer.status === 403
              ? { kind: "denied", text: "The files of this conversation are not available to you." }
              : answer.status === 0
                ? { kind: "offline", text: "Files could not be loaded. Check the connection and try again." }
                : { kind: "failed", text: answer.body?.error?.message || "Files could not be loaded. Try again." };
      setState((now) =>
        now.key === key ? { key, page: refused ? undefined : now.page, loading: false, problem } : now,
      );
    },
    [key],
  );
  useEffect(() => {
    let current = true;
    void transport("GET", channelFilesPath(conversationId)).then((answer) => {
      if (!current) return;
      if (answer.status !== 200) return failed(answer);
      channelFilesStore.set(key, { files: answer.body?.files ?? [], nextCursor: answer.body?.nextCursor });
      setState({ key, page: channelFilesStore.get(key), loading: false, problem: null });
    });
    return () => {
      current = false;
    };
  }, [key, transport, conversationId, failed, attempt]);
  function loadMore() {
    const cursor = state.page?.nextCursor;
    if (!cursor || state.loading) return;
    setState((now) => ({ ...now, loading: true, problem: null }));
    void transport("GET", channelFilesPath(conversationId, cursor)).then((answer) => {
      if (!live.current) return;
      if (answer.status !== 200) return failed(answer);
      channelFilesStore.append(key, { files: answer.body?.files ?? [], nextCursor: answer.body?.nextCursor });
      setState((now) =>
        now.key === key ? { key, page: channelFilesStore.get(key), loading: false, problem: null } : now,
      );
    });
  }
  return {
    page: state.page,
    loading: state.loading,
    problem: state.problem,
    loadMore,
    retry: () => {
      setState(start(key));
      setAttempt((n) => n + 1);
    },
  };
}

/** Opens one file at a time. The answer is "" or the sentence that says why it did not open. */
export function useOpenFile(download: KnowledgeDownload) {
  const [opening, setOpening] = useState("");
  const live = useLive();
  async function open(id: string, path: string, fileName: string, failure: string): Promise<string> {
    if (opening) return "";
    setOpening(id);
    try {
      await download(path, fileName);
      return "";
    } catch (e) {
      return live.current ? (e as Error)?.message || failure : "";
    } finally {
      if (live.current) setOpening("");
    }
  }
  return {
    opening,
    openFile: (conversationId: string, file: ChannelFile) =>
      open(file.id, channelFileDownloadPath(conversationId, file.id), file.fileName, "The file could not be opened. Try again."),
    openExport: (conversationId: string, boardId: string, { id, fileName }: Pick<BoardExport, "id" | "fileName">) =>
      open(id, boardExportDownloadPath(conversationId, boardId, id), fileName, "The export could not be opened. Try again."),
  };
}

const NO_RIGHTS: BoardPermissions = { edit: false, export: false };

/** @param active false while one board is open: the list is read again after it. */
export function useBoardList({ conversationId, transport }: KnowledgeRoom, active: boolean) {
  const [boards, setBoards] = useState<Board[] | null>(null);
  const [permissions, setPermissions] = useState<BoardPermissions>(NO_RIGHTS);
  const [problem, setProblem] = useState<KnowledgeProblem | null>(null);
  const [creating, setCreating] = useState(false);
  // One key per create attempt: a retry after a lost answer creates once.
  const createKey = useRef("");
  const shown = useRef(false);
  const live = useLive();
  const load = useCallback(async () => {
    const answer = await transport("GET", boardsPath(conversationId));
    if (!live.current) return;
    if (answer.status === 200) {
      shown.current = true;
      setBoards(answer.body?.boards ?? []);
      setPermissions(answer.body?.permissions ?? NO_RIGHTS);
      setProblem(null);
    } else if (isRefused(answer) && shown.current) {
      setBoards(null);
      setPermissions(NO_RIGHTS);
      setProblem({ kind: "gone", text: notAvailableText });
    } else if (answer.status === 404) {
      setProblem({
        kind: "unsupported",
        text: "Not available: this server does not offer boards and notes for this conversation.",
      });
    } else {
      setProblem({
        kind: answer.status === 0 ? "offline" : isRefused(answer) ? "denied" : "failed",
        text: refusal(answer, "Boards could not be loaded. Check the connection and try again."),
      });
    }
  }, [transport, conversationId, live]);
  useEffect(() => {
    if (!active) return;
    void Promise.resolve().then(load);
  }, [active, load]);

  /** Makes one board. Without a board the text says what is wrong; null: nothing happened. */
  async function create(kind: BoardKind, title: string): Promise<{ board: Board } | { problem: string } | null> {
    const wrong = boardTitleProblem(title);
    if (wrong) return { problem: wrong };
    if (creating) return null;
    setCreating(true);
    createKey.current ||= newBoardKey();
    const answer = await transport("POST", boardsPath(conversationId), {
      clientBoardId: createKey.current,
      kind,
      title: title.trim(),
    });
    if (!live.current) return null;
    setCreating(false);
    if ((answer.status === 200 || answer.status === 201) && answer.body?.board) {
      const board = answer.body.board as Board;
      createKey.current = "";
      setBoards((now) => [board, ...(now ?? []).filter(({ id }) => id !== board.id)]);
      return { board };
    }
    return { problem: refusal(answer, "The board could not be created. Check the connection and try again.") };
  }
  return {
    boards,
    permissions,
    problem,
    creating,
    create,
    retry: () => {
      setProblem(null);
      void load();
    },
  };
}

export function useBoardExports({ conversationId, transport }: KnowledgeRoom, boardId: string, replica: BoardReplica) {
  const [exports, setExports] = useState<BoardExport[]>([]);
  const [busy, setBusy] = useState<"" | "json" | "markdown" | "delete">("");
  const [error, setError] = useState("");
  const live = useLive();
  useEffect(() => {
    void transport("GET", boardExportsPath(conversationId, boardId)).then((answer) => {
      if (live.current && answer.status === 200) setExports(answer.body?.exports ?? []);
    });
  }, [transport, conversationId, boardId, live]);
  async function create(format: "json" | "markdown"): Promise<BoardExport | null> {
    if (busy) return null;
    setBusy(format);
    setError("");
    // The export reads the server's board: send this user's edits first.
    if (replica.hasUnsaved) await replica.flush(transport);
    const answer = await transport("POST", boardExportsPath(conversationId, boardId), { format });
    if (!live.current) return null;
    setBusy("");
    if ((answer.status === 200 || answer.status === 201) && answer.body?.export) {
      const created = answer.body.export as BoardExport;
      setExports((now) => [created, ...now.filter(({ id }) => id !== created.id)]);
      return created;
    }
    setError(refusal(answer, "The export could not be requested. Check the connection and try again."));
    return null;
  }
  async function remove(one: BoardExport) {
    if (busy) return;
    setBusy("delete");
    setError("");
    const answer = await transport("DELETE", boardExportPath(conversationId, boardId, one.id));
    if (!live.current) return;
    setBusy("");
    if (answer.status === 200 || answer.status === 404) setExports((now) => now.filter(({ id }) => id !== one.id));
    else setError(refusal(answer, "The export could not be deleted. Check the connection and try again."));
  }
  return { exports, busy, error, setError, create, remove };
}

/** The file behind a link, read with the reader's own access. null: it is being checked. */
export function useLinkedFile(transport: BoardTransport, conversationId: string, mediaId: string) {
  const [attempt, setAttempt] = useState(0);
  const scope = [conversationId, mediaId, attempt].join(":");
  const [found, setFound] = useState<{ scope: string; file: LinkedFile } | null>(null);
  useEffect(() => {
    let live = true;
    void resolveFileLink(jsonGet(transport), { conversationId, mediaId }).then((file) => {
      if (live) setFound({ scope, file });
    });
    return () => {
      live = false;
    };
  }, [transport, conversationId, mediaId, scope]);
  return { file: found?.scope === scope ? found.file : null, retry: () => setAttempt((n) => n + 1) };
}
