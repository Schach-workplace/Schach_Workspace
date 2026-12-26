// @vitest-environment happy-dom
// M11-T31. C-KNOW-04: somebody who may only read has no New and no Delete, and a line says Only read.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearBoardReplicas } from "../../../../../shared/communication/boards";
import { fakeBoardServer } from "../../../../../shared/communication/boards.cases";
import { clearChannelFiles } from "../../../../../shared/communication/channelFiles";
import { MessageProvider } from "../../../ui/Message";
import { ChatBoardsScreen } from "./ChatBoardsScreen";

type Answer = { status: number; body: unknown };
const env = vi.hoisted(() => ({
  answer: (() => undefined) as (method: string, path: string, body: unknown) => Answer | undefined,
  downloads: [] as string[],
}));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (fn: () => void) => useEffect(fn, [fn]) };
});
vi.mock("../../../client", () => ({
  client: {
    endpoint: "https://test",
    requestKnowledge: async (_company: string, method: string, path: string, body: unknown) =>
      env.answer(method, path, body) ?? { status: 404, body: {} },
  },
}));
vi.mock("../logic/mediaDownload", () => ({
  downloadPath: async (path: string) => {
    env.downloads.push(path);
  },
}));
vi.mock("../../shell/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    company: "c",
    session: { user: { id: "u1" } },
    work: { people: [{ id: "u1", name: "Test Person" }] },
  }),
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
    Keyboard: {
      isVisible: () => false,
      metrics: () => undefined,
      dismiss: () => {},
      addListener: () => ({ remove() {} }),
    },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      isScreenReaderEnabled: async () => false,
      getRecommendedTimeoutMillis: async (time: number) => time,
      announceForAccessibility: () => {},
    },
  };
});

let root: Root;
let host: HTMLElement;
const words = () => document.body.textContent ?? "";
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const wordsAre = (word: string) => (one: HTMLElement) =>
  one.getAttribute("aria-label") === word || one.textContent === word;
async function press(find: string | HTMLElement | null) {
  const target =
    typeof find === "string"
      ? [...document.querySelectorAll<HTMLElement>('[role="button"],[role="radio"],button')].find(wordsAre(find))
      : find;
  if (!target) throw new Error(`Nothing to press for ${String(find)} in ${words()}`);
  await act(async () => target.click());
}
async function until(done: () => boolean) {
  for (let i = 0; i < 200 && !done(); i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  expect(done(), words()).toBe(true);
}
async function open(boardId?: string) {
  await act(async () =>
    root.render(
      <MessageProvider>
        <ChatBoardsScreen conversationId="room-a" name="Site team" boardId={boardId} onBack={() => {}} />
      </MessageProvider>,
    ),
  );
}
const board = { id: "brd_1", conversationId: "room-a", kind: "board", title: "Plan", elementCount: 1, createdBy: "u1", updatedBy: "u1", createdAt: "", updatedAt: "" };
const boards = (edit: boolean) => ({ status: 200, body: { boards: [board], permissions: { edit, export: false } } });
const file = (id: string, fileName: string, kind: string) => ({
  id, fileName, kind, conversationId: "room-a", messageId: "m", userId: "u1", size: 2048, mimeType: "application/pdf",
  sha256: "x", state: "clean", sequence: 1, createdAt: "2026-05-01T10:00:00Z",
});

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // Every look at the clock is one second later, so that no tap counts as a double tap
  let clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  env.downloads = [];
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.mocked(Date.now).mockRestore();
  host.remove();
  clearBoardReplicas();
  clearChannelFiles();
});

it("has no New and no Delete for somebody who may only read", async () => {
  const server = fakeBoardServer("board", { edit: false, export: false });
  let sent = 0;
  server.apply("bob", "k1", [{ op: "set", id: "s1", kind: "sticky", baseVersion: 0, data: { text: "Hello", x: 1, y: 1 } }]);
  env.answer = (method, path, body) => {
    if (method !== "GET") sent++;
    if (path.endsWith("/files?limit=50")) return { status: 200, body: { files: [] } };
    if (path.endsWith("/boards")) return boards(false);
    if (path.endsWith("/exports")) return { status: 200, body: { exports: [] } };
    const wait = server.transport("alice")(method as "GET" | "POST", path, body);
    return wait as unknown as Answer;
  };
  await open();
  await until(() => words().includes("No files yet"));
  await press("Boards and notes");
  await until(() => !!byId("chat-board"));
  expect(words()).toContain("Only read");
  expect(byId("boards-new")).toBeNull();

  await press(byId("chat-board"));
  await until(() => !!byId("board-item"));
  expect(words()).toContain("Only read");
  expect(byId("board-add")).toBeNull();
  expect(byId("board-item")?.getAttribute("role")).not.toBe("button");
  await press(byId("board-more"));
  await until(() => !!byId("board-share"));
  expect(byId("board-delete")).toBeNull();
  expect(byId("board-files")).toBeNull();
  expect(sent).toBe(0);
});

it("makes a board, and says when the title is missing", async () => {
  const sent: unknown[] = [];
  const server = fakeBoardServer("notes");
  env.answer = (method, path, body) => {
    if (path.endsWith("/files?limit=50")) return { status: 200, body: { files: [] } };
    if (path.endsWith("/boards") && method === "POST") {
      sent.push(body);
      return { status: 201, body: { board: { ...board, kind: "notes" } } };
    }
    if (path.endsWith("/boards")) return { status: 200, body: { boards: [], permissions: { edit: true, export: true } } };
    if (path.endsWith("/exports")) return { status: 200, body: { exports: [] } };
    return server.transport("alice")(method as "GET" | "POST", path, body) as unknown as Answer;
  };
  await open();
  await press("Boards and notes");
  await until(() => !!byId("boards-new"));
  await press(byId("boards-new"));
  await press(byId("board-create"));
  expect(sent).toEqual([]);
  expect(words()).toContain("1 to 120");
  await act(async () => {
    const field = byId("board-title") as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Plan");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Notes");
  await press(byId("board-create"));
  await until(() => words().includes("These notes are empty"));
  expect(sent).toEqual([expect.objectContaining({ kind: "notes", title: "Plan" })]);
});

it("shows only the kind that was chosen, and opens a file", async () => {
  env.answer = (_method, path) =>
    path.endsWith("/files?limit=50")
      ? { status: 200, body: { files: [file("f1", "Budget.pdf", "document"), file("f2", "Site.jpg", "image")] } }
      : undefined;
  await open();
  await until(() => words().includes("Site.jpg"));
  await press("Document");
  expect(words()).toContain("Budget.pdf");
  expect(words()).not.toContain("Site.jpg");
  await press(byId("chat-file"));
  await press(byId("file-open"));
  await until(() => env.downloads.length === 1);
  expect(env.downloads[0]).toBe("/companies/c/conversations/room-a/media/f1/download");
});

it("says that a board is not available any more", async () => {
  env.answer = () => ({ status: 404, body: {} });
  await open("brd_1");
  await until(() => words().includes("This board is not available"));
});
