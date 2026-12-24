// @vitest-environment happy-dom
// Connect 2.0 T048 on phones: the files tab (paging, filters, open, share
// link), boards and notes over the shared BoardReplica with the shared fake
// board server behind the client's knowledge transport, the explicit
// read-only state, foreground-only polling, exports, the "Not available"
// state of an older server, and linked knowledge cards in message bodies.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Answer = { status: number; body: unknown };
type Route = (method: string, path: string, body: any) => Answer | undefined;

const env = vi.hoisted(() => ({
  inputs: new Map<string, { onChangeText?: (v: string) => void; onFocus?: () => void; onBlur?: () => void }>(),
  requests: [] as Array<{ method: string; path: string; body: any }>,
  route: (() => undefined) as (method: string, path: string, body: any) => { status: number; body: unknown } | undefined,
  server: null as null | { transport: (user: string) => (m: "GET" | "POST", p: string, b?: unknown) => Promise<{ status: number; body: any }> },
  appState: { currentState: "active" as string, listeners: new Set<(s: string) => void>() },
  shared: [] as string[],
  downloads: [] as string[],
}));

vi.mock("react-native", () => ({
  StyleSheet: { create: <T,>(s: T) => s },
  Share: {
    share: vi.fn(async ({ message }: { message: string }) => {
      env.shared.push(message);
      return {};
    }),
  },
  AppState: {
    get currentState() {
      return env.appState.currentState;
    },
    addEventListener: (_: string, fn: (s: string) => void) => {
      env.appState.listeners.add(fn);
      return { remove: () => env.appState.listeners.delete(fn) };
    },
  },
}));
vi.mock("./GluestackUI", () => ({
  Box: ({ children, accessibilityLabel }: any) => createElement("div", { "aria-label": accessibilityLabel }, children),
  Text: ({ children, accessibilityRole }: any) => createElement("span", { role: accessibilityRole }, children),
  TextInput: ({ accessibilityLabel, value, onChangeText, onFocus, onBlur }: any) => {
    env.inputs.set(accessibilityLabel, { onChangeText, onFocus, onBlur });
    return createElement("input", { "aria-label": accessibilityLabel, value, readOnly: true });
  },
  Pressable: ({ children, onPress, accessibilityLabel, accessibilityRole, accessibilityState }: any) =>
    createElement(
      "button",
      {
        onClick: onPress,
        "aria-label": accessibilityLabel,
        role: accessibilityRole === "checkbox" ? "checkbox" : undefined,
        "aria-checked": accessibilityRole === "checkbox" ? String(!!accessibilityState?.checked) : undefined,
      },
      children,
    ),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, accessibilityLabel, selected, disabled, busy }: any) =>
    createElement(
      "button",
      { onClick: onPress, "aria-label": accessibilityLabel ?? title, "aria-pressed": !!selected, disabled: !!disabled || !!busy },
      title,
    ),
}));
vi.mock("./features/chat/logic/mediaDownload", () => ({
  downloadPath: vi.fn(async (path: string) => {
    env.downloads.push(path);
  }),
}));
vi.mock("./client", () => ({
  client: {
    endpoint: "https://work.example",
    // The knowledge transport of the signed-in client: routed to the test's
    // answers, then to the shared fake board server.
    requestKnowledge: vi.fn(async (companyId: string, method: "GET" | "POST", path: string, body?: unknown) => {
      expect(companyId).toBe("co");
      env.requests.push({ method, path, body });
      const answer = env.route(method, path, body);
      if (answer) return answer;
      if (env.server) return env.server.transport("alice")(method, path, body);
      return { status: 404, body: { error: { code: "not_found", message: "Not found." } } };
    }),
  },
}));

import KnowledgeTabs, { KnowledgeLinkCards, boardOverview } from "./KnowledgeTabs";
import { fakeBoardServer } from "../../shared/communication/boards.cases";
import { BOARD_LINK_DENIED_TEXT, clearBoardReplicas } from "../../shared/communication/boards";
import { LINK_DENIED_TEXT, clearChannelFiles, knowledgeLink, type ChannelFile } from "../../shared/communication/channelFiles";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | null = null;
let host: HTMLElement;

async function mount(element: ReturnType<typeof createElement>) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
}
const tabs = (props: Record<string, unknown> = {}) =>
  createElement(KnowledgeTabs, { companyId: "co", userId: "u1", conversationId: "room-a", flushDelay: 5, pollInterval: 60_000, ...props });

const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label);
const buttons = (pattern: RegExp) => [...host.querySelectorAll("button")].filter((b) => pattern.test(b.getAttribute("aria-label") ?? ""));
async function press(label: string) {
  const b = button(label);
  if (!b) throw Error(`no button ${label}`);
  expect(b.disabled).toBe(false);
  await act(async () => b.click());
}
async function type(label: string, value: string) {
  const input = env.inputs.get(label);
  if (!input?.onChangeText) throw Error(`no input ${label}`);
  await act(async () => input.onFocus?.());
  await act(async () => input.onChangeText!(value));
  await act(async () => input.onBlur?.());
}
const text = () => host.textContent ?? "";
async function waitFor(check: () => void, timeout = 3000) {
  const start = Date.now();
  for (;;) {
    try {
      check();
      return;
    } catch (e) {
      if (Date.now() - start > timeout) throw e;
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
}
const posts = (suffix: string) => env.requests.filter((r) => r.method === "POST" && r.path.endsWith(suffix));

const file = (id: string, name: string, kind: ChannelFile["kind"] = "document"): ChannelFile => ({
  id,
  conversationId: "room-a",
  messageId: "m-" + id,
  userId: "u1",
  fileName: name,
  size: 2048,
  mimeType: "application/pdf",
  sha256: "x",
  kind,
  state: "clean",
  sequence: 1,
  createdAt: "2026-05-01T10:00:00Z",
});

beforeEach(() => {
  env.appState.currentState = "active";
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  env.inputs.clear();
  env.requests = [];
  env.route = () => undefined;
  env.server = null;
  env.appState.listeners.clear();
  env.shared = [];
  env.downloads = [];
  clearBoardReplicas();
  clearChannelFiles();
});

it("lists the room's files, filters them, loads more, opens one and shares its link", async () => {
  env.route = (method, path) => {
    if (path === "/conversations/room-a/files?limit=50")
      return { status: 200, body: { files: [file("f1", "Budget.pdf"), file("f2", "Site photo.jpg", "image")], nextCursor: "c1" } };
    if (path === "/conversations/room-a/files?limit=50&before=c1") return { status: 200, body: { files: [file("f3", "Minutes.pdf")] } };
    return undefined;
  };
  await mount(tabs());
  await waitFor(() => expect(text()).toContain("Budget.pdf"));
  expect(text()).toContain("Site photo.jpg");
  expect(text()).toContain("Document · 2.0 KB");
  expect(text()).not.toContain("Minutes.pdf");
  await press("Load more");
  await waitFor(() => expect(text()).toContain("Minutes.pdf"));
  expect(button("Load more")).toBeUndefined();
  // Kind filter and search narrow the list locally.
  await press("Image");
  expect(text()).not.toContain("Budget.pdf");
  expect(text()).toContain("Site photo.jpg");
  await press("All files");
  await type("Search files", "minutes");
  expect(text()).toContain("Minutes.pdf");
  expect(text()).not.toContain("Budget.pdf");
  await press("Open Minutes.pdf");
  expect(env.downloads).toEqual(["/companies/co/conversations/room-a/media/f3/download"]);
  await press("Share link to Minutes.pdf");
  expect(env.shared).toEqual(["https://work.example/#connect?company=co&conversation=room-a&file=f3"]);
  expect(text()).toContain("Only people who can read this conversation can open it.");
});

it.each([[404, false], [403, false], [503, true]])("answers %s to a later read of the files, files stay: %s", async (status, stay) => {
  let refused = false;
  env.route = (_m, path) => {
    if (!path.startsWith("/conversations/room-a/files")) return undefined;
    return refused ? { status, body: { error: { message: "Server words" } } } : { status: 200, body: { files: [file("f1", "Budget.pdf")] } };
  };
  await mount(tabs());
  await waitFor(() => expect(text()).toContain("Budget.pdf"));
  refused = true;
  act(() => root?.unmount());
  host.remove();
  await mount(tabs());
  await waitFor(() => expect(text()).toContain(stay ? "Server words" : "This is not available any more."));
  expect(text().includes("Budget.pdf")).toBe(stay);
});

it("drops the boards and the open board when the server refuses them", async () => {
  const server = fakeBoardServer("board");
  server.apply("bob", "k1", [{ op: "set", id: "s1", kind: "sticky", baseVersion: 0, data: { text: "Secret idea", x: 1, y: 1 } }]);
  env.server = server;
  let refused = false;
  env.route = (_m, path) => {
    if (refused) return { status: 404, body: { error: { code: "not_found" } } };
    if (path.endsWith("/exports")) return { status: 200, body: { exports: [] } };
    if (path === "/conversations/room-a/boards")
      return { status: 200, body: { boards: [{ id: "brd_1", conversationId: "room-a", kind: "board", title: "Launch board", elementCount: 1 }], permissions: { edit: true, export: true } } };
    return undefined;
  };
  await mount(tabs({ initialTab: "boards" }));
  await waitFor(() => expect(button("Open Launch board")).toBeTruthy());
  await press("Open Launch board");
  await waitFor(() => expect(button("Sticky note: Secret idea")).toBeTruthy());
  refused = true;
  await foreground();
  await waitFor(() => expect(text()).toContain("This is not available any more."));
  expect(text()).not.toContain("Secret idea");
  await press("All boards");
  await waitFor(() => expect(text()).toContain("This is not available any more."));
  expect(text()).not.toContain("Launch board");
  expect(button("Create")).toBeUndefined();
});

it("shows a simple Not available state when an older server has no files or boards routes", async () => {
  await mount(tabs());
  await waitFor(() => expect(text()).toContain("Not available"));
  await press("Boards & notes");
  await waitFor(() => expect(text()).toContain("Not available: this server does not offer boards"));
  expect(button("Create")).toBeUndefined();
});

it("shows a read-only board with the notice and no edit controls", async () => {
  const server = fakeBoardServer("board", { edit: false });
  server.apply("bob", "k1", [{ op: "set", id: "s1", kind: "sticky", baseVersion: 0, data: { text: "Hi", x: 10, y: 10, color: "yellow" } }]);
  env.server = server;
  env.route = (_m, path) => (path.endsWith("/exports") ? { status: 200, body: { exports: [] } } : undefined);
  await mount(tabs({ initialBoardId: "brd_1" }));
  await waitFor(() => expect(text()).toContain("Read-only: you can view this board but not change it."));
  expect(text()).toContain("Saved");
  await press("Sticky note: Hi");
  expect(buttons(/^Add /)).toHaveLength(0);
  expect(buttons(/^(Delete|Move|Color)/)).toHaveLength(0);
  expect(env.inputs.has("Text")).toBe(false);
  expect(env.requests.some((r) => r.method === "POST")).toBe(false);
});

it("adds a sticky as one ops batch, then edits its text, nudges, recolors and deletes it", async () => {
  const server = fakeBoardServer("board");
  env.server = server;
  env.route = (_m, path) => (path.endsWith("/exports") ? { status: 200, body: { exports: [] } } : undefined);
  await mount(tabs({ initialBoardId: "brd_1" }));
  await waitFor(() => expect(text()).toContain("Saved"));
  expect(text()).not.toContain("Read-only");
  await press("Add sticky note");
  // The local edit shows at once, before the server answers.
  expect(button("Sticky note")).toBeTruthy();
  await waitFor(() => expect(server.state()).toHaveLength(1));
  const ops = posts("/conversations/room-a/boards/brd_1/ops");
  expect(ops).toHaveLength(1);
  expect(ops[0].body.clientOpId).toBeTruthy();
  expect(ops[0].body.ops).toEqual([
    expect.objectContaining({ op: "set", kind: "sticky", baseVersion: 0, data: expect.objectContaining({ color: "yellow", x: 40, y: 40 }) }),
  ]);
  await waitFor(() => expect(text()).toContain("Saved"));
  await type("Text", "Launch plan");
  await waitFor(() => expect(server.state()[0].data.text).toBe("Launch plan"));
  expect(button("Sticky note: Launch plan")).toBeTruthy();
  await press("Move right");
  await waitFor(() => expect(server.state()[0].data.x).toBe(60));
  await press("Color blue");
  await waitFor(() => expect(server.state()[0].data.color).toBe("blue"));
  await press("Delete sticky note");
  await waitFor(() => expect(server.state()).toHaveLength(0));
  expect(text()).toContain("This board is empty.");
});

it("adds note blocks, makes one a to-do and checks it", async () => {
  const server = fakeBoardServer("notes");
  env.server = server;
  env.route = (_m, path) => (path.endsWith("/exports") ? { status: 200, body: { exports: [] } } : undefined);
  await mount(tabs({ initialBoardId: "brd_1" }));
  await waitFor(() => expect(text()).toContain("These notes are empty."));
  await press("Add block");
  await waitFor(() => expect(server.state()).toHaveLength(1));
  expect(server.state()[0].data).toEqual(expect.objectContaining({ style: "p", text: "" }));
  await type("Block 1 text", "Buy tiles");
  await press("Style of block 1");
  await press("To-do: block 1");
  await waitFor(() => expect(server.state()[0].data).toEqual(expect.objectContaining({ style: "todo", text: "Buy tiles" })));
  const done = button("Done: block 1")!;
  expect(done.getAttribute("aria-checked")).toBe("false");
  await press("Done: block 1");
  await waitFor(() => expect(server.state()[0].data.checked).toBe(true));
  expect(button("Done: block 1")!.getAttribute("aria-checked")).toBe("true");
  // Append, then insert after block 1: the order keys keep the sequence.
  await press("Add block");
  await press("Add block after block 1");
  await waitFor(() => expect(server.state()).toHaveLength(3));
  expect(new Set(server.state().map((e) => e.data.order)).size).toBe(3);
  expect(env.inputs.has("Block 3 text")).toBe(true);
  await press("Delete block 3");
  await waitFor(() => expect(server.state()).toHaveLength(2));
});

it("polls only while the app is in the foreground and again on return", async () => {
  const server = fakeBoardServer("board");
  env.server = server;
  env.route = (_m, path) => (path.endsWith("/exports") ? { status: 200, body: { exports: [] } } : undefined);
  await mount(tabs({ initialBoardId: "brd_1", pollInterval: 20 }));
  await waitFor(() => expect(text()).toContain("Saved"));
  const changes = () => env.requests.filter((r) => r.path.includes("/changes?since=")).length;
  await waitFor(() => expect(changes()).toBeGreaterThan(0));
  // Someone else's change arrives with the next poll.
  server.apply("bob", "k1", [{ op: "set", id: "s9", kind: "sticky", baseVersion: 0, data: { text: "From Bob" } }]);
  await waitFor(() => expect(button("Sticky note: From Bob")).toBeTruthy());
  env.appState.currentState = "background";
  await act(async () => {
    for (const fn of env.appState.listeners) fn("background");
    await new Promise((r) => setTimeout(r, 40));
  });
  const before = changes();
  await act(async () => {
    await new Promise((r) => setTimeout(r, 100));
  });
  expect(changes()).toBe(before);
  env.appState.currentState = "active";
  await act(async () => {
    for (const fn of env.appState.listeners) fn("active");
  });
  await waitFor(() => expect(changes()).toBeGreaterThan(before));
});

it("exports a board, lists and opens the export, and shows a refusal", async () => {
  env.server = fakeBoardServer("board");
  let refuse = false;
  env.route = (method, path, body) => {
    if (method === "GET" && path === "/conversations/room-a/boards/brd_1/exports") return { status: 200, body: { exports: [] } };
    if (method === "POST" && path === "/conversations/room-a/boards/brd_1/exports") {
      if (refuse) return { status: 503, body: { error: { code: "scanner_unavailable", message: "File scanning is unavailable. Try again later." } } };
      return {
        status: 201,
        body: {
          export: {
            id: "ex1",
            boardId: "brd_1",
            conversationId: "room-a",
            format: body.format,
            revision: 0,
            createdBy: "u1",
            createdAt: "2026-05-01T10:00:00Z",
            fileName: "plan.md",
            size: 120,
            sha256: "x",
            mimeType: "text/markdown",
            state: "clean",
            expiresAt: "",
          },
        },
      };
    }
    return undefined;
  };
  await mount(tabs({ initialBoardId: "brd_1" }));
  await waitFor(() => expect(button("Export Markdown")).toBeTruthy());
  await press("Export Markdown");
  await waitFor(() => expect(text()).toContain("plan.md"));
  expect(posts("/boards/brd_1/exports").map((r) => r.body)).toEqual([{ format: "markdown" }]);
  expect(text()).toContain("Markdown · revision 0");
  await press("Open plan.md");
  expect(env.downloads).toEqual(["/companies/co/conversations/room-a/boards/brd_1/exports/ex1/download"]);
  refuse = true;
  await press("Export JSON");
  await waitFor(() => expect(text()).toContain("File scanning is unavailable. Try again later."));
});

it("creates a board from the list and hides create without the right to post", async () => {
  const server = fakeBoardServer("notes");
  env.server = server;
  let canEdit = true;
  env.route = (method, path, body) => {
    if (method === "GET" && path === "/conversations/room-a/boards")
      return { status: 200, body: { boards: [], permissions: { edit: canEdit, export: true } } };
    if (method === "POST" && path === "/conversations/room-a/boards") {
      expect(body).toEqual(expect.objectContaining({ kind: "notes", title: "Plan" }));
      expect(body.clientBoardId).toBeTruthy();
      return { status: 201, body: { board: { id: "brd_1", conversationId: "room-a", kind: "notes", title: "Plan", revision: 0, elementCount: 0 } } };
    }
    if (path.endsWith("/exports")) return { status: 200, body: { exports: [] } };
    return undefined;
  };
  await mount(tabs({ initialTab: "boards" }));
  await waitFor(() => expect(text()).toContain("No boards or notes yet."));
  await press("Create");
  expect(text()).toContain("A title has 1 to 120 characters");
  await type("Board title", "Plan");
  await press("Notes");
  await press("Create");
  await waitFor(() => expect(text()).toContain("These notes are empty."));
  await press("All boards");
  canEdit = false;
  act(() => root?.unmount());
  host.remove();
  await mount(tabs({ initialTab: "boards" }));
  await waitFor(() => expect(text()).toContain("You can open the boards here but not create new ones."));
  expect(button("Create")).toBeUndefined();
});

it("resolves linked file cards with the reader's own access and gates board links", async () => {
  env.route = (_m, path) => {
    if (path === "/conversations/room-a/files/f1") return { status: 200, body: { file: file("f1", "Budget.pdf") } };
    if (path === "/conversations/room-x/files/f2") return { status: 404, body: { error: { code: "not_found" } } };
    return undefined;
  };
  const server = "https://work.example";
  const body = [
    "See",
    knowledgeLink(server, "co", { kind: "file", conversationId: "room-a", mediaId: "f1" }),
    knowledgeLink(server, "co", { kind: "file", conversationId: "room-x", mediaId: "f2" }),
    knowledgeLink(server, "co", { kind: "board", conversationId: "room-a", boardId: "brd_1" }),
    knowledgeLink(server, "co", { kind: "board", conversationId: "room-x", boardId: "brd_9" }),
  ].join(" ");
  const onOpenBoard = vi.fn();
  await mount(
    createElement(KnowledgeLinkCards, {
      body,
      companyId: "co",
      canOpenConversation: (id: string) => id === "room-a",
      onOpenBoard,
    }),
  );
  await waitFor(() => expect(text()).toContain("Budget.pdf"));
  await waitFor(() => expect(text()).toContain(LINK_DENIED_TEXT));
  // Only three links are shown per message (the shared limit).
  expect(buttons(/^Open board$/)).toHaveLength(1);
  await press("Open Budget.pdf");
  expect(env.downloads).toEqual(["/companies/co/conversations/room-a/media/f1/download"]);
  await press("Open board");
  expect(onOpenBoard).toHaveBeenCalledWith({ conversationId: "room-a", boardId: "brd_1" });
  // A board link of a room the reader cannot open shows the neutral text.
  act(() => root?.unmount());
  host.remove();
  await mount(
    createElement(KnowledgeLinkCards, {
      body: knowledgeLink(server, "co", { kind: "board", conversationId: "room-x", boardId: "brd_9" }),
      companyId: "co",
      canOpenConversation: () => false,
      onOpenBoard,
    }),
  );
  expect(text()).toContain(BOARD_LINK_DENIED_TEXT);
  expect(button("Open board")).toBeUndefined();
});

const inputValue = (label: string) => (host.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement | null)?.value;
async function foreground() {
  await act(async () => {
    for (const fn of env.appState.listeners) fn("active");
  });
}

it("never writes an untouched draft over another edit and refuses a typed one based on the focus-time version", async () => {
  const server = fakeBoardServer("board");
  server.apply("bob", "b0", [{ op: "set", id: "s1", kind: "sticky", baseVersion: 0, data: { text: "first", x: 1, y: 1 } }]);
  env.server = server;
  env.route = (_m, path) => (path.endsWith("/exports") ? { status: 200, body: { exports: [] } } : undefined);
  await mount(tabs({ initialBoardId: "brd_1" }));
  await waitFor(() => expect(button("Sticky note: first")).toBeTruthy());
  await press("Sticky note: first");
  await act(async () => env.inputs.get("Text")!.onFocus!());
  // Bob changes the text while Alice's field is focused; her poll brings it in.
  server.apply("bob", "b1", [{ op: "set", id: "s1", baseVersion: 1, data: { text: "bob's text" } }]);
  await foreground();
  await waitFor(() => expect(button("Sticky note: bob's text")).toBeTruthy());
  expect(inputValue("Text")).toBe("first");
  // Leaving the field without typing sends nothing and shows Bob's text.
  await act(async () => env.inputs.get("Text")!.onBlur!());
  await act(async () => new Promise((r) => setTimeout(r, 30)));
  expect(posts("/ops")).toHaveLength(0);
  expect(inputValue("Text")).toBe("bob's text");
  // Alice focuses again (version 2), Bob edits again, Alice types and leaves.
  await act(async () => env.inputs.get("Text")!.onFocus!());
  server.apply("bob", "b2", [{ op: "set", id: "s1", baseVersion: 2, data: { text: "bob again" } }]);
  await act(async () => env.inputs.get("Text")!.onChangeText!("alice's text"));
  await act(async () => env.inputs.get("Text")!.onBlur!());
  await waitFor(() => expect(text()).toContain("Someone else changed this while you were editing it"));
  expect(posts("/ops")[0].body.ops).toEqual([{ op: "set", id: "s1", baseVersion: 2, data: { text: "alice's text" } }]);
  expect(server.state()[0].data.text).toBe("bob again");
  await press("Use my version");
  await waitFor(() => expect(server.state()[0].data.text).toBe("alice's text"));
});

it("commits a pending draft when the sheet unmounts", async () => {
  const server = fakeBoardServer("notes");
  server.apply("bob", "b0", [{ op: "set", id: "b1", kind: "block", baseVersion: 0, data: { order: "i", style: "p", text: "" } }]);
  env.server = server;
  env.route = (_m, path) => (path.endsWith("/exports") ? { status: 200, body: { exports: [] } } : undefined);
  await mount(tabs({ initialBoardId: "brd_1" }));
  await waitFor(() => expect(env.inputs.get("Block 1 text")).toBeTruthy());
  await act(async () => env.inputs.get("Block 1 text")!.onFocus!());
  await act(async () => env.inputs.get("Block 1 text")!.onChangeText!("typed just before closing"));
  act(() => root!.unmount());
  root = null;
  await waitFor(() => expect(server.state()[0].data.text).toBe("typed just before closing"));
});

it("deletes a board and an export the reader may delete, after a confirmation", async () => {
  const server = fakeBoardServer("board");
  env.server = server;
  const deleted: string[] = [];
  const x = (id: string, createdBy: string, fileName: string) => ({ id, boardId: "brd_1", conversationId: "room-a", format: "json", revision: 0, createdBy, createdAt: "", fileName, size: 1, sha256: "x", mimeType: "application/json", state: "clean", expiresAt: "" });
  env.route = (method, path) => {
    if (method === "DELETE") {
      deleted.push(path);
      return { status: 200, body: { id: "x" } };
    }
    if (method === "GET" && path.endsWith("/exports")) return { status: 200, body: { exports: [x("ex1", "u1", "mine.json"), x("ex2", "u2", "theirs.json")] } };
    if (method === "GET" && path === "/conversations/room-a/boards") return { status: 200, body: { boards: [], permissions: { edit: true, export: true } } };
    return undefined;
  };
  await mount(tabs({ initialBoardId: "brd_1" }));
  await waitFor(() => expect(button("Delete mine.json")).toBeTruthy());
  expect(button("Delete theirs.json")).toBeUndefined();
  await press("Delete mine.json");
  expect(deleted).toEqual([]);
  await press("Confirm delete mine.json");
  await waitFor(() => expect(button("Open mine.json")).toBeUndefined());
  expect(deleted).toEqual(["/conversations/room-a/boards/brd_1/exports/ex1"]);
  await press("Delete this board");
  await press("Confirm delete board");
  await waitFor(() => expect(text()).toContain("No boards or notes yet."));
  expect(deleted[1]).toBe("/conversations/room-a/boards/brd_1");
});

it("fits negative and distant board coordinates without changing them", () => {
  const elements = [{id:"left",kind:"rect",data:{x:-800,y:12,w:20,h:40}}, {id:"right",kind:"ellipse",data:{x:2800,y:12,w:80,h:80}}] as Parameters<typeof boardOverview>[0];
  const [a,b] = boardOverview(elements);
  expect(parseFloat(a.style.left)).toBeGreaterThan(0);
  expect(parseFloat(b.style.left)).toBeGreaterThan(parseFloat(a.style.left));
  expect(a.style.top).toEqual(b.style.top);
  expect(parseFloat(b.style.left)+parseFloat(b.style.width)).toBeLessThan(100);
  expect(elements[0].data.x).toBe(-800);
});
