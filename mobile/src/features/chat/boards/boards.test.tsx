// @vitest-environment happy-dom
// M11-T31.7: the rules of the old sheet Files and boards (KnowledgeTabs), on the new pages: changing a whiteboard and
// notes, two people on one text, polling, saved files, lost rights, an older server, and the cards of links.
import { act, createElement, useLayoutEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOARD_LINK_DENIED_TEXT, clearBoardReplicas } from "../../../../../shared/communication/boards";
import { fakeBoardServer } from "../../../../../shared/communication/boards.cases";
import { clearChannelFiles, knowledgeLink, LINK_DENIED_TEXT } from "../../../../../shared/communication/channelFiles";
import { MessageProvider } from "../../../ui/Message";
import { BoardPage } from "./BoardPage";
import type { KnowledgeAnswer, KnowledgeRoom } from "./boardTransport";
import { ChatBoardsScreen } from "./ChatBoardsScreen";
import { LinkCards } from "./LinkCard";
import { useBoard } from "./useBoard";

type Route = (method: string, path: string, body: any) => { status: number; body: unknown } | undefined;
const env = vi.hoisted(() => ({
  route: (() => undefined) as Route,
  server: null as null | { transport: (user: string) => (method: "GET" | "POST", path: string, body?: unknown) => Promise<any> },
  requests: [] as { method: string; path: string; body: any }[],
  app: { state: "active", listeners: new Set<(state: string) => void>() },
  downloads: [] as string[],
  shared: [] as string[],
}));
// A board saves itself after a pause, so these tests wait on the real clock
vi.setConfig({ testTimeout: 20_000 });
async function answer(method: string, path: string, body?: unknown): Promise<KnowledgeAnswer> {
  env.requests.push({ method, path, body });
  const own = env.route(method, path, body);
  if (own) return own;
  if (path.endsWith("/exports") && method === "GET") return { status: 200, body: { exports: [] } };
  if (env.server && /\/boards\/[^/]+/.test(path)) return env.server.transport("alice")(method as "GET", path, body);
  return { status: 404, body: { error: { code: "not_found" } } };
}
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (fn: () => void) => useEffect(fn, [fn]) };
});
vi.mock("../../../client", () => ({
  client: {
    endpoint: "https://test",
    requestKnowledge: (_company: string, method: string, path: string, body: unknown) => answer(method, path, body),
  },
}));
vi.mock("../logic/mediaDownload", () => ({
  downloadPath: async (path: string) => {
    env.downloads.push(path);
  },
}));
vi.mock("../../shell/WorkspaceProvider", () => ({
  useWorkspace: () => ({ company: "c", session: { user: { id: "u1" } }, work: { people: [] } }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 26, left: 0 }),
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Keyboard: { isVisible: () => false, metrics: () => undefined, dismiss: () => {}, addListener: () => ({ remove() {} }) },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      isScreenReaderEnabled: async () => false,
      getRecommendedTimeoutMillis: async (time: number) => time,
      announceForAccessibility: () => {},
    },
    AppState: {
      get currentState() {
        return env.app.state;
      },
      addEventListener: (_event: string, listener: (state: string) => void) => {
        env.app.listeners.add(listener);
        return { remove: () => env.app.listeners.delete(listener) };
      },
    },
    Share: {
      share: async ({ message }: { message: string }) => {
        env.shared.push(message);
      },
    },
  };
});

const BOARD = "/conversations/room-a/boards/brd_1";
const room: KnowledgeRoom = {
  companyId: "c", userId: "u1", conversationId: "room-a", origin: "https://test", transport: answer,
  download: async (path) => void env.downloads.push(path),
  share: async (message) => void env.shared.push(message),
};
let root: Root;
let host: HTMLElement;
const onBack = vi.fn();
const words = () => document.body.textContent ?? "";
const all = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const byId = (id: string) => all(id).at(-1);
/** What can be pressed under this name. The last one lies on top. */
const named = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="button"],[role="radio"],[role="checkbox"],button')]
    .filter((one) => (one.getAttribute("aria-label") ?? one.textContent) === name)
    .at(-1);
const startsWith = (start: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="button"]')].find((one) => one.getAttribute("aria-label")?.startsWith(start));
async function press(target: HTMLElement | undefined) {
  if (!target) throw new Error(`Nothing to press in ${words()}`);
  await act(async () => target.click());
}
const wait = (time: number) => act(async () => new Promise((resolve) => setTimeout(resolve, time)));
async function until(done: () => boolean) {
  for (let i = 0; i < 400 && !done(); i++) await wait(5);
  expect(done(), words()).toBe(true);
}
const field = () => byId("board-text") as HTMLTextAreaElement;
const focus = () => act(async () => void field().dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
const leave = () => act(async () => void field().dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
async function write(element: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const kind = element.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(kind.prototype, "value")!.set!.call(element, text);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** The app comes to the front: an open board asks at once what others changed. */
const toFront = () =>
  act(async () => {
    env.app.state = "active";
    for (const listener of env.app.listeners) listener("active");
  });
const show = (page: ReactNode) => act(async () => root.render(<MessageProvider>{page}</MessageProvider>));
const showBoard = () => show(<BoardPage room={room} boardId="brd_1" onBack={onBack} />);
const showChat = () => show(<ChatBoardsScreen conversationId="room-a" name="Site team" onBack={onBack} />);
const again = async () => {
  await act(async () => root.unmount());
  root = createRoot(host);
};
const posts = (end: string) => env.requests.filter(({ method, path }) => method === "POST" && path.endsWith(end));
const note = (text: string) => ({ op: "set" as const, id: "s1", kind: "sticky" as const, baseVersion: 0, data: { text, x: 1, y: 1 } });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // Every look at the clock is one second later, so that no tap counts as a double tap
  let clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  onBack.mockClear();
  env.route = () => undefined;
  env.server = null;
  env.requests = [];
  env.downloads = [];
  env.shared = [];
  env.app.state = "active";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.mocked(Date.now).mockRestore();
  host.remove();
  env.app.listeners.clear();
  clearBoardReplicas();
  clearChannelFiles();
});

describe("a whiteboard", () => {
  it("shows a new note at once, changes its words, place and colour, and deletes it after a question", async () => {
    const server = fakeBoardServer("board");
    env.server = server;
    await showBoard();
    await until(() => !!byId("board-add"));
    await press(byId("board-add"));
    await press(byId("board-add-sticky"));
    expect(all("board-item")).toHaveLength(1);
    expect(server.state()).toHaveLength(0);
    await until(() => server.state().length === 1);
    expect(posts("/ops")).toHaveLength(1);
    expect(posts("/ops")[0].body.clientOpId).toBeTruthy();
    expect(posts("/ops")[0].body.ops).toEqual([
      expect.objectContaining({
        op: "set", kind: "sticky", baseVersion: 0, data: expect.objectContaining({ color: "yellow", x: 40, y: 40 }),
      }),
    ]);
    expect(byId("board-place")?.textContent).toBe("Place: 40 across, 40 down. Size: 160 by 120");

    await focus();
    await write(field(), "Launch plan");
    await until(() => server.state()[0].data.text === "Launch plan");
    expect(byId("board-item")?.textContent).toContain("Launch plan");
    await press(named("Move right"));
    expect(byId("board-place")?.textContent).toContain("60 across, 40 down");
    await until(() => server.state()[0].data.x === 60);
    await press(named("Blue"));
    await until(() => server.state()[0].data.color === "blue");
    await press(byId("board-item-delete"));
    await until(() => words().includes("Delete this from the board?") && !byId("board-item-delete"));
    expect(server.state()).toHaveLength(1);
    await press(named("Delete"));
    await until(() => server.state().length === 0);
    expect(words()).toContain("This board is empty");
  });

  it("never writes an untouched text over the change of somebody else, and asks when both wrote", async () => {
    const server = fakeBoardServer("board");
    server.apply("bob", "b0", [note("first")]);
    env.server = server;
    await showBoard();
    await until(() => !!byId("board-item"));
    await press(byId("board-item"));
    await focus();
    server.apply("bob", "b1", [{ op: "set", id: "s1", baseVersion: 1, data: { text: "bob's text" } }]);
    await toFront();
    await until(() => !!byId("board-item")?.textContent?.includes("bob's text"));
    expect(field().value).toBe("first");
    // Leaving the field without a letter sends nothing
    await leave();
    await wait(30);
    expect(posts("/ops")).toHaveLength(0);
    expect(field().value).toBe("bob's text");

    await focus();
    server.apply("bob", "b2", [{ op: "set", id: "s1", baseVersion: 2, data: { text: "bob again" } }]);
    await write(field(), "alice's text");
    await leave();
    await until(() => words().includes("Somebody else changed this while you were writing."));
    expect(posts("/ops")[0].body.ops).toEqual([{ op: "set", id: "s1", baseVersion: 2, data: { text: "alice's text" } }]);
    expect(server.state()[0].data.text).toBe("bob again");
    expect(byId("board-note")?.textContent).toContain("alice's text");
    await press(byId("board-use-mine"));
    await until(() => server.state()[0].data.text === "alice's text");
  });

  it("reads what others changed when the app comes back, and takes all away when the right ends", async () => {
    const server = fakeBoardServer("board");
    server.apply("bob", "b0", [note("Secret idea")]);
    env.server = server;
    await showBoard();
    await until(() => words().includes("Secret idea"));
    server.apply("bob", "b1", [{ ...note("From Bob"), id: "s9" }]);
    await toFront();
    await until(() => words().includes("From Bob"));
    env.route = () => ({ status: 404, body: { error: { code: "not_found" } } });
    await toFront();
    await until(() => words().includes("This board is not available"));
    expect(words()).not.toContain("Secret idea");
    expect(words()).not.toContain("From Bob");
  });

  it("asks for changes only while the app is in front", async () => {
    env.server = fakeBoardServer("board");
    let loaded = false;
    function Probe() {
      const { replica } = useBoard(room, "brd_1", { pollInterval: 20 });
      useLayoutEffect(() => {
        loaded = replica.loaded;
      });
      return null;
    }
    await show(<Probe />);
    const changes = () => env.requests.filter(({ path }) => path.includes("/changes?since=")).length;
    await until(() => loaded && changes() > 0);
    env.app.state = "background";
    await wait(40);
    const before = changes();
    await wait(100);
    expect(changes()).toBe(before);
    await toFront();
    await until(() => changes() > before);
  });
});

describe("notes", () => {
  it("adds lines, makes one a to-do and ticks it, and puts a line between two others", async () => {
    const server = fakeBoardServer("notes");
    env.server = server;
    /** The lines as they stand on the page. */
    const lines = () => server.state().sort((a, b) => (a.data.order! < b.data.order! ? -1 : 1));
    await showBoard();
    await until(() => words().includes("These notes are empty"));
    await press(byId("notes-add"));
    await until(() => lines().length === 1);
    expect(lines()[0].data).toMatchObject({ style: "p", text: "" });
    await focus();
    await write(field(), "Buy tiles");
    await press(named("To-do"));
    await until(() => lines()[0].data.style === "todo" && lines()[0].data.text === "Buy tiles");
    await press(named("Close"));
    await until(() => !byId("board-text"));
    expect(named("Buy tiles")?.getAttribute("aria-checked")).toBe("false");
    await press(named("Buy tiles"));
    await until(() => lines()[0].data.checked === true);
    expect(named("Buy tiles")?.getAttribute("aria-checked")).toBe("true");

    await press(byId("notes-add"));
    await until(() => lines().length === 2);
    const [first, last] = lines().map(({ id }) => id);
    await press(named("Close"));
    await until(() => !byId("board-text"));
    await press(named("Change Buy tiles"));
    await press(named("Add a line below"));
    await until(() => lines().length === 3);
    expect(new Set(lines().map(({ data }) => data.order)).size).toBe(3);
    expect([lines()[0].id, lines()[2].id]).toEqual([first, last]);
    // The new line is open now
    await press(named("Delete this line"));
    await until(() => words().includes("Delete this line?") && !byId("board-text"));
    await press(named("Delete"));
    await until(() => lines().length === 2);
    expect(lines().map(({ id }) => id)).toEqual([first, last]);
  });

  it("saves the last words when the page closes while somebody writes", async () => {
    const server = fakeBoardServer("notes");
    server.apply("bob", "b0", [{ op: "set", id: "b1", kind: "block", baseVersion: 0, data: { order: "i", style: "p", text: "" } }]);
    env.server = server;
    await showBoard();
    await until(() => !!byId("notes-line"));
    await press(byId("notes-line"));
    await focus();
    await write(field(), "typed just before closing");
    await again();
    await until(() => server.state()[0].data.text === "typed just before closing");
  });
});

describe("saved files of a board", () => {
  const saved = (id: string, fileName: string, format = "json", createdBy = "u1") => ({
    id, boardId: "brd_1", conversationId: "room-a", format, revision: 0, createdBy, createdAt: "2026-05-01T10:00:00Z",
    fileName, size: 120, sha256: "x", mimeType: "text/plain", state: "clean", expiresAt: "",
  });
  async function openFiles() {
    await until(() => !!byId("board-more"));
    await press(byId("board-more"));
    await until(() => !!byId("board-files"));
    await press(byId("board-files"));
  }

  it("saves one, opens and shares it, and says why the server refused", async () => {
    env.server = fakeBoardServer("board");
    let refuse = false;
    env.route = (method, path, body) => {
      if (method !== "POST" || !path.endsWith("/exports")) return undefined;
      return refuse
        ? { status: 503, body: { error: { code: "scanner_unavailable", message: "File scanning is unavailable. Try again later." } } }
        : { status: 201, body: { export: saved("ex1", "plan.md", body.format) } };
    };
    await showBoard();
    await openFiles();
    await press(byId("board-save-text"));
    await until(() => !!startsWith("plan.md"));
    expect(posts("/exports").map(({ body }) => body)).toEqual([{ format: "markdown" }]);
    await press(startsWith("plan.md"));
    await press(named("Open"));
    await until(() => env.downloads.length === 1);
    expect(env.downloads).toEqual([`${BOARD}/exports/ex1/download`]);
    await openFiles();
    await press(startsWith("plan.md"));
    await press(named("Share link"));
    await until(() => env.shared.length === 1);
    expect(env.shared).toEqual([
      knowledgeLink("https://test", "c", { kind: "export", conversationId: "room-a", boardId: "brd_1", exportId: "ex1" }),
    ]);
    refuse = true;
    await openFiles();
    await press(byId("board-save-data"));
    await until(() => words().includes("File scanning is unavailable. Try again later."));
  });

  it("deletes only what this person may delete, and asks first", async () => {
    env.server = fakeBoardServer("board");
    const deleted: string[] = [];
    env.route = (method, path) => {
      if (method === "DELETE") {
        deleted.push(path);
        return { status: 200, body: { id: "x" } };
      }
      if (path.endsWith("/exports"))
        return { status: 200, body: { exports: [saved("ex1", "mine.json"), saved("ex2", "theirs.json", "json", "u2")] } };
      return undefined;
    };
    await showBoard();
    await openFiles();
    await until(() => !!startsWith("theirs.json"));
    await press(startsWith("theirs.json"));
    expect(named("Open")).toBeDefined();
    expect(named("Delete file")).toBeUndefined();
    await press(named("Close"));
    await until(() => !named("Open"));
    await openFiles();
    await press(startsWith("mine.json"));
    await press(named("Delete file"));
    await until(() => words().includes("Delete this file?"));
    expect(deleted).toEqual([]);
    await press(named("Delete file"));
    await until(() => deleted.length === 1 && !startsWith("mine.json"));
    expect(deleted).toEqual([`${BOARD}/exports/ex1`]);
    await until(() => !!startsWith("theirs.json"));
    await press(named("Close"));
    await until(() => !startsWith("theirs.json"));

    await press(byId("board-more"));
    await press(byId("board-delete"));
    await until(() => words().includes("Delete this board?"));
    expect(deleted).toHaveLength(1);
    await press(named("Delete board"));
    await until(() => onBack.mock.calls.length === 1);
    expect(deleted[1]).toBe(BOARD);
  });
});

const file = (id: string, fileName: string) => ({
  id, fileName, kind: "document", conversationId: "room-a", messageId: "m", userId: "u1", size: 2048,
  mimeType: "application/pdf", sha256: "x", state: "clean", sequence: 1, createdAt: "2026-05-01T10:00:00Z",
});

describe("the files of a chat", () => {
  it("loads older ones, finds one by its name and shares its link", async () => {
    env.route = (_method, path) => {
      if (path === "/conversations/room-a/files?limit=50")
        return { status: 200, body: { files: [file("f1", "Budget.pdf")], nextCursor: "c1" } };
      if (path === "/conversations/room-a/files?limit=50&before=c1") return { status: 200, body: { files: [file("f3", "Minutes.pdf")] } };
      return undefined;
    };
    await showChat();
    await until(() => words().includes("Budget.pdf"));
    expect(words()).not.toContain("Minutes.pdf");
    await press(named("Load more"));
    await until(() => words().includes("Minutes.pdf"));
    expect(named("Load more")).toBeUndefined();
    await write(document.querySelector<HTMLInputElement>('input[aria-label="Find a file"]')!, "minutes");
    expect(all("chat-file")).toHaveLength(1);
    await press(byId("chat-file"));
    await press(byId("file-share"));
    await until(() => env.shared.length === 1);
    expect(env.shared).toEqual(["https://test/#connect?company=c&conversation=room-a&file=f3"]);
    await until(() => words().includes("Only people who can read this conversation can open it."));
  });

  it.each([[404, false], [403, false], [503, true]])("answers %s to a later read of the files, files stay: %s", async (status, stay) => {
    let refused = false;
    env.route = (_method, path) => {
      if (!path.startsWith("/conversations/room-a/files")) return undefined;
      return refused
        ? { status, body: { error: { message: "Server words" } } }
        : { status: 200, body: { files: [file("f1", "Budget.pdf")] } };
    };
    await showChat();
    await until(() => words().includes("Budget.pdf"));
    refused = true;
    await again();
    await showChat();
    await until(() => words().includes(stay ? "Server words" : "Not available any more"));
    expect(words().includes("Budget.pdf")).toBe(stay);
  });
});

describe("the list of boards", () => {
  const list: Route = (_method, path) =>
    path === "/conversations/room-a/boards"
      ? {
          status: 200,
          body: {
            boards: [{ id: "brd_1", conversationId: "room-a", kind: "board", title: "Launch board", elementCount: 1, updatedAt: "" }],
            permissions: { edit: true, export: true },
          },
        }
      : undefined;

  it("comes back after a board, and says so when the right to see it ended", async () => {
    const server = fakeBoardServer("board");
    server.apply("bob", "b0", [note("Secret idea")]);
    env.server = server;
    env.route = list;
    await showChat();
    await press(named("Boards and notes"));
    await until(() => !!byId("chat-board"));
    expect(byId("chat-board")?.textContent).toContain("Whiteboard, 1 item");
    await press(byId("chat-board"));
    await until(() => words().includes("Secret idea"));
    await press(named("Back"));
    await until(() => !!byId("chat-board"));
    await press(byId("chat-board"));
    await until(() => words().includes("Secret idea"));

    env.route = () => ({ status: 404, body: { error: { code: "not_found" } } });
    await toFront();
    await until(() => words().includes("This board is not available"));
    await press(named("Back"));
    await until(() => words().includes("Not available any more"));
    expect(words()).not.toContain("Launch board");
    expect(byId("boards-new")).toBeUndefined();
  });

  it("says that an older server has no files and no boards", async () => {
    await showChat();
    await until(() => words().includes("this server does not offer the files"));
    await press(named("Boards and notes"));
    await until(() => words().includes("this server does not offer boards and notes"));
    expect(byId("boards-new")).toBeUndefined();
  });
});

describe("the links in a message", () => {
  const onOpenBoard = vi.fn();
  const cards = (...targets: Parameters<typeof knowledgeLink>[2][]) =>
    show(
      <LinkCards
        body={["See", ...targets.map((target) => knowledgeLink("https://test", "c", target))].join(" ")}
        companyId="c"
        canOpenConversation={(id) => id === "room-a"}
        onOpenBoard={onOpenBoard}
      />,
    );
  beforeEach(() => onOpenBoard.mockClear());

  it("opens a file and a board only with the access of the reader", async () => {
    env.route = (_method, path) =>
      path === "/conversations/room-a/files/f1" ? { status: 200, body: { file: file("f1", "Budget.pdf") } } : undefined;
    await cards(
      { kind: "file", conversationId: "room-a", mediaId: "f1" },
      { kind: "file", conversationId: "room-x", mediaId: "f2" },
      { kind: "board", conversationId: "room-a", boardId: "brd_1" },
      { kind: "board", conversationId: "room-a", boardId: "brd_4" }, // a message shows three cards at most
    );
    await until(() => words().includes("Budget.pdf") && words().includes(LINK_DENIED_TEXT));
    expect(all("link-card")).toHaveLength(3);
    await press(byId("link-file"));
    await until(() => env.downloads.length === 1);
    expect(env.downloads).toEqual(["/companies/c/conversations/room-a/media/f1/download"]);
    await press(byId("link-board"));
    expect(onOpenBoard).toHaveBeenCalledExactlyOnceWith({ conversationId: "room-a", boardId: "brd_1" });
  });

  it("says nothing about a board in a chat that the reader cannot open", async () => {
    await cards({ kind: "board", conversationId: "room-x", boardId: "brd_9" });
    expect(words()).toContain(BOARD_LINK_DENIED_TEXT);
    expect(byId("link-board")).toBeUndefined();
    expect(env.requests).toEqual([]);
  });

  it("opens a saved file, and also its board", async () => {
    await cards({ kind: "export", conversationId: "room-a", boardId: "brd_1", exportId: "ex1" });
    await press(byId("link-export"));
    await until(() => env.downloads.length === 1);
    expect(env.downloads).toEqual([`/companies/c${BOARD}/exports/ex1/download`]);
    await press(byId("link-board"));
    expect(onOpenBoard).toHaveBeenCalledExactlyOnceWith({ conversationId: "room-a", boardId: "brd_1" });
  });
});
