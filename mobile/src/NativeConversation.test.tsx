// @vitest-environment happy-dom
import {
  act,
  createElement,
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  type ReactNode,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  writeHistoryPosition,
  clearAllDrafts,
  readDraft,
  writeDraft,
} from "./conversationDrafts";
import NativeConversation from "./NativeConversation";
import { client, NativeApiError } from "./client";
import checkIcon from "../assets/tabs/check.png";
import checkCheckIcon from "../assets/tabs/check-check.png";
import { colors } from "./mobileTheme";
vi.mock("./KeyboardFrame", () => ({
  default: ({ children }: any) => createElement("div", {}, children),
}));
vi.mock("./MobileUI", () => ({
  StatusNotice: ({ children }: { children: ReactNode }) => createElement("div", {}, children),
}));
vi.mock("./IntelligenceLauncher", () => ({ IntelligenceSheet: () => null }));
vi.mock("./CallRuntime", () => ({ startChatCall: vi.fn(), supportsNativeCalls: () => true }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
const state = vi.hoisted(() => ({
  events: [] as any[],
  target: "",
  thread: null as any,
  offline: false,
  rows: [] as any[],
  olderRows: [] as any[],
  olderReads: 0,
  reads: [] as number[],
  list: null as any,
  listWindow: 0,
  scrolls: [] as number[],
  jumps: [] as number[],
  posts: [] as unknown[],
  loseFirstPost: true,
  metadataGate: null as Promise<void> | null,
  exportAllowed: false,
  exportRequests: [] as unknown[],
  exportGate: null as Promise<void> | null,
  exportFailures: 0,
  share: vi.fn(),
  w: {} as any,
  syncFailures: [] as unknown[],
  roomFailure: null as unknown,
  snapshotCursor: undefined as string | undefined,
  kind: "group",
  metadataReads: 0,
  receiptCalls: [] as { path: string; method: string; body?: unknown }[],
  receiptView: { available: true, members: [] } as unknown,
  receiptGate: null as Promise<void> | null,
  postingBlocked: false,
  announcement: false,
  externalShared: false,
  anchors: {} as Record<string, unknown>,
}));
vi.mock("./shareDocument", () => ({ shareDocument: state.share }));
vi.mock("./client", () => ({
  NativeApiError: class extends Error {},
  client: {
    endpoint: "https://fixture.test",
    requestCapabilities: vi.fn(async () => ({ messageFormats: [] })),
    requestThread: vi.fn((path: string) => state.thread(path)),
    requestReceipt: vi.fn(async (path: string, method = "GET", body?: unknown) => {
      state.receiptCalls.push({ path, method, body });
      if (path.endsWith("/connect/v2/receipts"))
        return { conversationId: "chat", applied: (body as any).applied, read: 0 };
      if (state.receiptGate) await state.receiptGate;
      return state.receiptView;
    }),
    request: vi.fn(async (_path: string, method = "GET", body?: unknown) => {
      if (method === "POST" && _path.endsWith("/exports")) {
        state.exportRequests.push(body);
        if (state.exportGate) await state.exportGate;
        if (state.exportFailures > 0) {
          state.exportFailures--;
          throw Error("Response lost");
        }
        return { messages: [{ id: "first" }], auditId: "audit" };
      }
      if (method === "POST" && _path.endsWith("/messages")) {
        state.posts.push(body);
        if (state.loseFirstPost && state.posts.length === 1)
          throw Error("Response lost");
        return { message: { id: "accepted" } };
      }
      if (state.offline) throw Error("Network unavailable");
      if (_path.endsWith("/anchor")) {
        const anchor = state.anchors[_path.split("/messages/")[1].split("/")[0]];
        if (!anchor) throw Object.assign(Error("This resource was not found."), { status: 404 });
        return { anchor };
      }
      if (_path.includes("/sync")) {
        if (state.syncFailures.length) throw state.syncFailures.shift();
        return { events: state.events, cursor: "events", hasMore: false };
      }
      if (_path.includes("/messages?cursor=older")) {
        state.olderReads++;
        return { messages: state.olderRows, cursor: "done", hasMore: false };
      }
      if (_path.endsWith("/messages"))
        return {
          messages: state.rows,
          cursor: "older",
          hasMore: state.olderRows.length > 0,
          ...(state.snapshotCursor ? { eventsCursor: state.snapshotCursor } : {}),
        };
      if (_path.endsWith("/read")) {
        state.reads.push((body as any).sequence);
        return {};
      }
      if (state.roomFailure) throw state.roomFailure;
      if (state.metadataGate) await state.metadataGate;
      if (_path.endsWith("/conversations/chat")) state.metadataReads++;
      return {
        conversation: {
          id: "chat",
          title: "Site",
          kind: state.kind,
          public: false,
          archived: false,
          postingBlocked: state.postingBlocked,
          version: 1,
          forwarding: state.exportAllowed ? "selected" : "deny",
          ...(state.externalShared ? { externalShared: true } : {}),
          ...(state.announcement ? { postingPolicy: "announcement", topic: "Company news" } : {}),
        },
        members: [{ userId: "person", role: state.exportAllowed ? "owner" : "member", epoch: 1 }],
        ...(state.announcement
          ? { permissions: { post: false, manage: false, editDetails: false, setPostingPolicy: false } }
          : {}),
      };
    }),
  },
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ messageId: state.target }),
  router: { back: vi.fn(), push: vi.fn(), replace: vi.fn(), canGoBack: vi.fn(() => false) },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("./Media", () => ({ default: () => null }));
// T048: the sheet and link cards are covered in KnowledgeTabs.test.tsx; here
// only how the conversation opens them.
vi.mock("./KnowledgeTabs", () => ({
  default: (props: { conversationId: string; initialBoardId?: string }) =>
    createElement("div", { "data-knowledge": `${props.conversationId}:${props.initialBoardId ?? ""}` }),
  KnowledgeLinkCards: (props: {
    body: string;
    canOpenConversation: (id: string) => boolean;
    onOpenBoard: (t: { conversationId: string; boardId: string }) => void;
  }) =>
    props.body.includes("board=")
      ? createElement(
          "button",
          { onClick: () => props.onOpenBoard({ conversationId: "chat", boardId: "brd_1" }) },
          props.canOpenConversation("chat") ? "Open linked board" : "Linked board denied",
        )
      : null,
}));
vi.mock("./capture", () => {
  const owner = { subscribe: () => () => {}, shouldPresentPreview: () => false };
  return { captureOwner: () => owner, chatCaptureScope: vi.fn() };
});
vi.mock("./ChatRecording", () => ({ default: () => null }));
vi.mock("./VoiceWaveforms", () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("./ChatPicture", () => ({ default: () => null }));
vi.mock("./LinkedWork", () => ({ default: () => null }));
vi.mock("./PublicationSheet", () => ({ default: () => null }));
vi.mock("./Structured", () => ({ default: () => null }));
vi.mock("./ChatControls", () => ({ default: () => null }));
// T025's live line has its own tests (presence.ui.test.tsx); this fake socket has no presence.
vi.mock("./presence", () => ({ ConversationActivity: () => null }));
const realtime = vi.hoisted(() => ({ lease: null as any }));
vi.mock("./realtime", () => ({ acquireRealtime: () => realtime.lease }));
function fakeLease(status: string) {
  const rooms = new Map<string, (hint: unknown) => void>();
  const statuses = new Set<(status: string) => void>();
  const syncs = new Set<(sync: unknown) => void>();
  const connection = {
    status,
    onSync: (listener: (sync: unknown) => void) => {
      syncs.add(listener);
      return () => syncs.delete(listener);
    },
    subscribe: (id: string, listener: (hint: unknown) => void) => {
      rooms.set(id, listener);
      return () => rooms.delete(id);
    },
    onStatus: (listener: (status: string) => void) => {
      statuses.add(listener);
      return () => statuses.delete(listener);
    },
    onHint: () => () => {},
  };
  return { connection, rooms, statuses, syncs, release: vi.fn() };
}
vi.mock("./Workspace", () => ({
  useWorkspace: () => state.w,
  Page: ({
    children,
    showCompanyHeader,
  }: {
    children: ReactNode;
    showCompanyHeader?: boolean;
  }) => createElement("div", { "data-company-header": showCompanyHeader }, children),
}));
vi.mock("./ConnectList", () => ({
  conversationName: () => "Site",
  SearchSheet: () => null,
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({
    title,
    onPress,
    disabled,
    busy,
  }: {
    title: string;
    onPress: () => void;
    disabled?: boolean;
    busy?: boolean;
  }) => createElement("button", { onClick: onPress, disabled: disabled || busy }, title),
  PersonAvatar: () => null,
  Sheet: ({ children, title, footer, onClose }: { children: ReactNode; title: string; footer?: ReactNode; onClose?: () => void }) =>
    createElement("section", { "aria-label": title }, createElement("button", { onClick: onClose }, "Close"), children, footer),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  Modal: ({ children, visible }: any) => visible ? createElement("section", {}, children) : null,
  useWindowDimensions: () => ({ width: 320, height: 640 }),
  Keyboard: { metrics: () => undefined, addListener: () => ({ remove() {} }) },
  FlatList: forwardRef(function List(props: any, ref) {
    const { data, renderItem, ListHeaderComponent, ListFooterComponent } = props;
    useLayoutEffect(() => {
      state.list = props;
    });
    useImperativeHandle(ref, () => ({
      scrollToIndex(v: { index: number }) {
        state.jumps.push(v.index);
      },
      scrollToOffset(v: { offset: number }) {
        state.scrolls.push(v.offset);
      },
    }));
    return createElement(
      "div",
      {},
      ListHeaderComponent,
      // A real FlatList windows its rows; `state.listWindow` lets a test
      // with a very large fixture do the same instead of mounting every row.
      ...(state.listWindow ? data.slice(0, state.listWindow) : data).map((item: any, index: number) =>
        props.CellRendererComponent
          ? createElement(
              props.CellRendererComponent,
              {
                key: item.id,
                cellKey: item.id,
                index,
                item,
                onLayout: () => {},
              },
              renderItem({ item, index }),
            )
          : renderItem({ item, index }),
      ),
      ListFooterComponent,
    );
  }),
  View: ({
    children,
    style,
    accessibilityLabel,
    accessibilityRole,
  }: {
    children: ReactNode;
    style?: { alignSelf?: string } | { alignSelf?: string }[];
    accessibilityLabel?: string;
    accessibilityRole?: string;
  }) => {
    const geometry = Array.isArray(style) ? Object.assign({}, ...style) : style;
    return createElement("div", { "data-align-self": geometry?.alignSelf, "aria-label": accessibilityLabel, role: accessibilityRole === "image" ? "img" : accessibilityRole }, children);
  },
  Text: ({ children }: { children: ReactNode }) =>
    createElement("span", {}, children),
  Image: ({ testID, source, style }: { testID?: string; source: string; style?: { tintColor?: string }[] }) =>
    testID === "message-receipt-icon"
      ? createElement("img", { src: source, "data-testid": testID, "data-tint": Object.assign({}, ...(style ?? [])).tintColor })
      : null,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    accessibilityRole,
    disabled,
  }: {
    children: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    disabled?: boolean;
  }) => createElement(
    "button",
    { onClick: onPress, "aria-label": accessibilityLabel, role: accessibilityRole, disabled },
    children,
  ),
  KeyboardAvoidingView: ({ children }: { children: ReactNode }) =>
    createElement("div", {}, children),
  ScrollView: forwardRef(function NativeScroll(
    { children }: { children: ReactNode },
    ref,
  ) {
    useImperativeHandle(ref, () => ({ scrollToEnd: () => {} }));
    return createElement("div", {}, children);
  }),
  TextInput: ({
    value,
    onChangeText,
    accessibilityLabel,
    editable,
  }: {
    value: string;
    onChangeText: (value: string) => void;
    accessibilityLabel: string;
    editable?: boolean;
  }) =>
    createElement("textarea", {
      "aria-label": accessibilityLabel,
      value,
      disabled: editable === false,
      onInput: (e: any) => onChangeText(e.currentTarget.value),
    }),
}));
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  state.events = [];
  state.target = "";
  state.thread = vi.fn();
  state.offline = false;
  state.posts = [];
  state.loseFirstPost = true;
  state.metadataGate = null;
  state.exportAllowed = false;
  state.exportRequests = [];
  state.exportGate = null;
  state.exportFailures = 0;
  state.share.mockReset();
  state.syncFailures = [];
  state.roomFailure = null;
  state.snapshotCursor = undefined;
  state.kind = "group";
  state.announcement = false;
  state.externalShared = false;
  state.metadataReads = 0;
  state.receiptCalls = [];
  state.receiptView = { available: true, members: [] };
  state.receiptGate = null;
  state.postingBlocked = false;
  state.rows = [];
  state.olderRows = [];
  state.anchors = {};
  state.olderReads = 0;
  realtime.lease = null;
  state.reads = [];
  state.list = null;
  state.listWindow = 0;
  state.scrolls = [];
  state.jumps = [];
  state.w = {
    company: "company",
    selected: "chat",
    foreground: true,
    session: { user: { id: "person" } },
    work: { me: { role: "member" }, people: [] },
    setError: vi.fn(),
    invalidatePrivateViews: vi.fn(),
  };
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  clearAllDrafts();
});
it("keeps conversation tools available without an in-content Back button", async () => {
  await act(async () => root.render(<NativeConversation />));
  expect(container.textContent).not.toContain("Details");
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Conversation menu"]')!.click());
  expect(container.textContent).toContain("Details");
  expect(container.textContent).not.toContain("Export messages");
  expect([...container.querySelectorAll("button")].some((button) => /^(?:‹ )?Back\b/i.test(button.textContent ?? ""))).toBe(false);
});

it("exports only reviewed messages and keeps the same retry key after a share failure", async () => {
  state.exportAllowed = true;
  state.rows = ["first", "second"].map((id, index) => ({
    id, body: `Export fixture ${id}`, sequence: index + 1, revision: 2, conversationId: "chat",
    senderId: "person", createdAt: "2026-12-15T08:00:00Z", mediaIds: [],
  }));
  state.share.mockRejectedValueOnce(Error("Sharing could not open")).mockResolvedValueOnce(undefined);
  await act(async () => root.render(<NativeConversation />));
  const tap = (label: string) => act(async () => {
    const button = Array.from(container.querySelectorAll("button"))
      .find((node) => node.getAttribute("aria-label")?.includes(label) || node.textContent === label);
    expect(button, label).toBeDefined();
    button!.click();
  });
  await tap("Conversation menu");
  await tap("Export messages");
  const submit = [...container.querySelectorAll("button")]
    .find((button) => button.textContent === "Export selected messages");
  expect(submit?.disabled).toBe(true);
  await tap("Export fixture first");
  const purpose = container.querySelector<HTMLTextAreaElement>('[aria-label="Export purpose"]')!;
  await act(async () => {
    purpose.value = "Reviewed copy";
    purpose.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await tap("I understand this creates an independent copy");
  await tap("Export selected messages");
  expect(state.exportRequests).toEqual([expect.objectContaining({
    messageIds: ["first"], messageRevisions: { first: 2 }, expectedPolicyVersion: 1,
    purpose: "Reviewed copy", acknowledgedIndependentCopy: true, retryKey: expect.any(String),
  })]);
  expect(container.textContent).toContain("Sharing could not open");
  await tap("Retry export");
  expect(state.exportRequests[1]).toEqual(state.exportRequests[0]);
  expect(state.share).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[aria-label="Export messages"]')).toBeNull();
});
it("selects at most 100 of 125 loaded messages with limit feedback and the reviewed revision map", async () => {
  state.exportAllowed = true;
  state.rows = Array.from({ length: 125 }, (_, index) => ({
    id: `m${index}`, body: `Bulk ${index}`, sequence: index + 1, revision: 1 + (index % 2), conversationId: "chat",
    senderId: "person", createdAt: "2026-12-15T08:00:00Z", mediaIds: [],
  }));
  state.share.mockResolvedValue(undefined);
  // All 125 rows stay loaded (the cap logic works on them), but like a real
  // virtualized list only a screenful is mounted. Mounting 125 chat rows plus
  // 125 export rows on every one of ~6 state changes took ~0.7 s idle and
  // blew the 5 s default under CPU contention.
  state.listWindow = 12;
  await act(async () => root.render(<NativeConversation />));
  const tap = (label: string) => act(async () => {
    const button = Array.from(container.querySelectorAll("button"))
      .find((node) => node.getAttribute("aria-label")?.includes(label) || node.textContent === label);
    expect(button, label).toBeDefined();
    button!.click();
  });
  await tap("Conversation menu");
  await tap("Export messages");
  expect(container.textContent).toContain("0 of 100 messages selected");
  await tap("Select newest 100");
  expect(container.textContent).toContain("100 of 100 messages selected");
  expect(container.textContent).toContain("Selection limit reached");
  const purpose = container.querySelector<HTMLTextAreaElement>('[aria-label="Export purpose"]')!;
  await act(async () => {
    purpose.value = "Bulk review";
    purpose.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await tap("I understand this creates an independent copy");
  await tap("Export selected messages");
  const [request] = state.exportRequests as any[];
  expect(request.messageIds).toHaveLength(100);
  expect(request.messageIds[0]).toBe("m25");
  expect(request.messageIds.at(-1)).toBe("m124");
  expect(request.messageRevisions).toMatchObject({ m25: 2, m124: 1 });
  expect(Object.keys(request.messageRevisions)).toHaveLength(100);
  expect(request.retryKey).toEqual(expect.any(String));
});
it("reuses the frozen retry key after closing and reopening export for the same review", async () => {
  state.exportAllowed = true;
  state.exportFailures = 1;
  state.rows = ["first", "second"].map((id, index) => ({
    id, body: `Reopen fixture ${id}`, sequence: index + 1, revision: 3, conversationId: "chat",
    senderId: "person", createdAt: "2026-12-15T08:00:00Z", mediaIds: [],
  }));
  state.share.mockResolvedValue(undefined);
  await act(async () => root.render(<NativeConversation />));
  const tap = (label: string, exact = false) => act(async () => {
    const button = Array.from(container.querySelectorAll("button")).find((node) =>
      exact ? node.getAttribute("aria-label") === label || node.textContent === label
        : node.getAttribute("aria-label")?.includes(label) || node.textContent === label);
    expect(button, label).toBeDefined();
    button!.click();
  });
  const review = async () => {
    await tap("Conversation menu");
    await tap("Export messages");
    await tap("Reopen fixture second");
    const purpose = container.querySelector<HTMLTextAreaElement>('[aria-label="Export purpose"]')!;
    await act(async () => {
      purpose.value = "Reviewed copy";
      purpose.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await tap("I understand this creates an independent copy");
    await tap("Export selected messages");
  };
  await review();
  expect(container.textContent).toContain("Response lost");
  await tap("Close", true);
  expect(container.querySelector('[aria-label="Export purpose"]')).toBeNull();
  await review();
  const keys = (state.exportRequests as any[]).map((request) => request.retryKey);
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  expect(state.share).toHaveBeenCalledTimes(1);
});
it("keeps the same pending message across a recoverable polling outage", async () => {
  await act(async () => root.render(createElement(NativeConversation)));
  const input = container.querySelector(
    'textarea[aria-label="Message"]',
  )! as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(input, "Preserve this private draft");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    Array.from(container.querySelectorAll("button"))
      .find((b) => b.textContent === "Send")!
      .click(),
  );
  expect(state.posts).toHaveLength(1);
  state.offline = true;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15000);
  });
  expect(
    container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Message"]',
    )?.value,
  ).toBe("Preserve this private draft");
  state.offline = false;
  await act(async () =>
    Array.from(container.querySelectorAll("button"))
      .find((b) => b.textContent === "Retry same message")!
      .click(),
  );
  expect(state.posts).toHaveLength(2);
  expect(state.posts[0]).toEqual(state.posts[1]);
});

it("places outgoing and incoming messages on opposite sides with their body in the accessible name", async () => {
  state.rows = [
    { senderId: "other", body: "Incoming update" },
    { senderId: "person", body: "Outgoing response" },
  ].map((row, index) => ({
    ...row,
    id: "alignment-" + index,
    sequence: index + 1,
    revision: 1,
    createdAt: "2026-10-10T12:00:00Z",
    removed: false,
    replyToId: "",
    mediaIds: [],
  }));
  await act(async () => root.render(<NativeConversation />));
  expect(container.querySelector('[data-company-header="false"]')).not.toBeNull();
  const incoming = container.querySelector(
    '[aria-label="Company member: Incoming update"]',
  );
  const outgoing = container.querySelector(
    '[aria-label="You: Outgoing response"]',
  );
  expect(incoming?.closest("[data-align-self]")?.getAttribute("data-align-self"))
    .toBe("flex-start");
  expect(outgoing?.closest("[data-align-self]")?.getAttribute("data-align-self"))
    .toBe("flex-end");
});

it("marks automated messages, visibly and in the accessible name (T050)", async () => {
  state.rows = [
    { senderId: "person", body: "Request received", automation: { workflowId: "wfl", workflowName: "Intake bot" } },
    { senderId: "person", body: "Typed by me" },
  ].map((row, index) => ({
    ...row,
    id: "automated-" + index,
    sequence: index + 1,
    revision: 1,
    createdAt: "2026-10-10T12:00:00Z",
    removed: false,
    replyToId: "",
    mediaIds: [],
  }));
  await act(async () => root.render(<NativeConversation />));
  expect(container.querySelector('[aria-label="You (Automated · Intake bot): Request received"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="You: Typed by me"]')).not.toBeNull();
  expect(container.textContent!.split("Automated · Intake bot")).toHaveLength(2);
});

it("opens a scanned picture using its accessible thumbnail action", async () => {
  state.rows = [{
    id: "image-message", conversationId: "chat", sequence: 1, revision: 1,
    senderId: "other", body: "site.png", createdAt: "2026-10-10T12:00:00Z",
    removed: false, mediaIds: ["picture"],
    images: [{ id: "picture", fileName: "site.png" }],
  }];
  await act(async () => root.render(<NativeConversation />));
  expect(container.textContent).not.toContain("site.png");
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Open shared image"]')!.click());
  expect(container.querySelector('[aria-label="Image preview"]')).not.toBeNull();
  expect(container.textContent).not.toContain("site.png");
});

it("shows an attachment whose stored bytes are missing as unavailable instead of a download", async () => {
  state.rows = [{
    id: "lost-message", conversationId: "chat", sequence: 1, revision: 1,
    senderId: "other", body: "report.pdf", createdAt: "2026-10-10T12:00:00Z",
    removed: false, mediaIds: ["lost"], unavailableMediaIds: ["lost"],
  }];
  await act(async () => root.render(<NativeConversation />));
  expect(container.textContent).toContain("File unavailable");
  expect(container.textContent).not.toContain("Download attachment");
});

it("requests one older page when the reader scrolls up near the beginning", async () => {
  const row = (sequence: number) => ({
    id: `history-${sequence}`, sequence, revision: 1, body: `Message ${sequence}`,
    senderId: "other", createdAt: "2026-10-10T12:00:00Z", removed: false, mediaIds: [],
  });
  state.rows = [row(10)];
  state.olderRows = [row(9)];
  await act(async () => root.render(<NativeConversation />));
  const scroll = (y: number) => state.list.onScroll({ nativeEvent: {
    contentOffset: { y }, contentSize: { height: 600 }, layoutMeasurement: { height: 200 },
  } });
  await act(async () => {
    state.list.onLayout({ nativeEvent: { layout: { height: 200 } } });
    state.list.onContentSizeChange(300, 600);
    state.list.onEndReached({ distanceFromEnd: 0 });
    state.list.onScrollBeginDrag();
    scroll(250);
    scroll(350);
    state.list.onEndReached({ distanceFromEnd: 50 });
    state.list.onEndReached({ distanceFromEnd: 50 });
  });
  expect(state.olderReads).toBe(1);
  expect(state.list.data.map((message: { sequence: number }) => message.sequence)).toEqual([10, 9]);
  await act(async () => state.list.onContentSizeChange(300, 800));
  expect(state.scrolls).toEqual([0]);
});

it("uses stable virtual list IDs and acknowledges the highest viewed sequence only at foreground bottom", async () => {
  state.rows = Array.from({ length: 100 }, (_, i) => ({
    id: "m" + (i + 1),
    sequence: i + 1,
    revision: 1,
    body: "Message " + (i + 1),
    senderId: "person",
    createdAt: "2026-10-10T12:00:00Z",
    removed: false,
    replyToId: "",
    mediaIds: [],
  }));
  await act(async () => root.render(<NativeConversation />));
  expect(state.list.data).toHaveLength(100);
  expect(state.list.keyExtractor(state.rows[39])).toBe("m40");
  expect(state.list.maintainVisibleContentPosition).toEqual({
    minIndexForVisible: 0,
    autoscrollToTopThreshold: 70,
  });
  expect(state.reads).toEqual([]);
  const scroll = (y: number) => state.list.onScroll({
    nativeEvent: { contentOffset: { y } },
  });
  await act(async () => scroll(900));
  await act(async () =>
    state.list.onViewableItemsChanged({
      viewableItems: [{ item: state.rows[39] }],
    }),
  );
  expect(state.reads).toEqual([]);
  await act(async () => scroll(0));
  expect(state.reads).toEqual([40]);
  await act(async () =>
    state.list.onViewableItemsChanged({
      viewableItems: [{ item: state.rows[99] }],
    }),
  );
  expect(state.reads).toEqual([40, 100]);
  state.w = { ...state.w, foreground: false };
  await act(async () => root.render(<NativeConversation />));
  await act(async () =>
    state.list.onViewableItemsChanged({
      viewableItems: [{ item: { ...state.rows[99], sequence: 101 } }],
    }),
  );
  expect(state.reads).toEqual([40, 100]);
});

it("acknowledges a visible first message in a short chat without a scroll event", async () => {
  state.rows = [{
    id: "m1", sequence: 1, revision: 1, body: "Ready to review",
    senderId: "peer", createdAt: "2026-10-10T12:00:00Z",
    removed: false, replyToId: "", mediaIds: [],
  }];
  await act(async () => root.render(<NativeConversation />));
  await act(async () => state.list.onContentSizeChange(320, 100));
  await act(async () => state.list.onViewableItemsChanged({ viewableItems: [{ item: state.rows[0] }] }));
  expect(state.reads).toEqual([]);
  await act(async () => state.list.onLayout({ nativeEvent: { layout: { height: 400 } } }));
  expect(state.reads).toEqual([1]);
});

it("opens at the newest message without loading an old saved range", async () => {
  const scope = {
    serverOrigin: "https://fixture.test",
    companyId: "company",
    userId: "person",
    conversationId: "chat",
  };
  state.rows = Array.from({ length: 100 }, (_, i) => ({
    id: "m" + (i + 101),
    sequence: i + 101,
    revision: 1,
    body: "Fresh " + (i + 1),
    senderId: "person",
    createdAt: "2026-10-10T12:00:00Z",
    removed: false,
    replyToId: "",
    mediaIds: [],
  }));
  state.olderRows = [{ ...state.rows[0], id: "m80", sequence: 80 }];
  writeHistoryPosition(scope, {
    oldestSequence: 1,
    anchorId: "m80",
    offset: -15,
    atBottom: false,
  });
  await act(async () => root.render(<NativeConversation />));
  await act(async () => state.list.onContentSizeChange(320, 2000));
  expect(state.scrolls).toEqual([]);
  await act(async () => state.list.onLayout({ nativeEvent: { layout: { height: 400 } } }));
  expect(state.list.inverted).toBe(true);
  expect(state.list.data[0]?.id).toBe("m200");
  expect(state.scrolls).toEqual([0]);
  expect(state.jumps).toEqual([]);
  expect(state.olderReads).toBe(0);
});

it("keeps the newest message at offset zero until the reader drags into history", async () => {
  state.rows = [{
    id: "latest", sequence: 10000, revision: 1, body: "Last message",
    senderId: "peer", createdAt: "2026-10-10T12:00:00Z",
    removed: false, replyToId: "", mediaIds: [],
  }];
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    state.list.onLayout({ nativeEvent: { layout: { height: 400 } } });
    state.list.onContentSizeChange(320, 2000);
    state.list.onContentSizeChange(320, 2200);
  });
  expect(state.scrolls).toEqual([0, 0]);
  await act(async () => {
    state.list.onScrollBeginDrag();
    state.list.onScroll({ nativeEvent: { contentOffset: { y: 350 } } });
    state.list.onContentSizeChange(320, 2400);
  });
  expect(state.scrolls).toEqual([0, 0]);
});

it("keeps an explicit message jump when the initial history lays out", async () => {
  state.rows = [1, 2, 3].map((sequence) => ({
    id: "m" + sequence,
    sequence,
    revision: 1,
    body: "Message " + sequence,
    senderId: "peer",
    createdAt: "2026-10-10T12:00:00Z",
    removed: false,
    replyToId: "",
    mediaIds: [],
  }));
  state.target = "m1";
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    state.list.onLayout({ nativeEvent: { layout: { height: 400 } } });
    state.list.onContentSizeChange(320, 700);
  });
  expect(state.jumps).toEqual([2]);
  expect(state.scrolls).toEqual([]);
});

it("rejects an old target result after target replacement on a mounted native route", async () => {
  let release: (v: any) => void = () => {};
  state.thread = vi.fn(async (path: string) =>
    path.includes("/old/")
      ? new Promise((r) => (release = r))
      : {
          root: { id: "new", body: "Current target", removed: false },
          messages: [],
        },
  );
  state.target = "old";
  await act(async () => root.render(<NativeConversation />));
  expect(state.thread).toHaveBeenCalled();
  state.target = "new";
  await act(async () => root.render(<NativeConversation />));
  expect(container.textContent).toContain("Current target");
  await act(async () =>
    release({
      root: { id: "old", body: "Old private target", removed: false },
      messages: [],
    }),
  );
  expect(container.textContent).not.toContain("Old private target");
});

const dependencyRoot = {
  id: "root",
  sequence: 1,
  revision: 1,
  body: "Invalidated private root",
  removed: false,
  replyToId: "",
  senderId: "person",
  createdAt: "2026-10-10T12:00:00Z",
  mediaIds: [],
};
const dependencyReply = {
  ...dependencyRoot,
  id: "reply",
  sequence: 2,
  body: "Loaded reply",
  replyToId: "root",
};
const dependencyScope = {
  serverOrigin: "https://fixture.test",
  companyId: "company",
  userId: "person",
  conversationId: "chat",
};
it("enables task and expense/request actions in a private direct message", async () => {
  state.kind = "dm";
  state.exportAllowed = false;
  state.rows = [dependencyRoot];
  await act(async () => root.render(<NativeConversation />));
  await act(async () =>
    [...container.querySelectorAll<HTMLButtonElement>("button[aria-label]")]
      .find((button) => button.getAttribute("aria-label")?.startsWith("You: "))!
      .click(),
  );
  const menu = container.querySelector('[aria-label="Message actions"]')!;
  const buttons = [...menu.querySelectorAll<HTMLButtonElement>("button")];
  expect(buttons.find((b) => b.textContent === "Create task")?.disabled).toBe(false);
  expect(buttons.find((b) => b.textContent === "Publish request / expense draft")?.disabled).toBe(false);
  expect(menu.textContent).not.toContain("This conversation does not allow work publication.");
});
async function openReplyThread() {
  await act(async () =>
    [...container.querySelectorAll<HTMLButtonElement>("button[aria-label]")]
      .filter((button) => button.getAttribute("aria-label")?.startsWith("You: "))
      .at(0)!
      .click(),
  );
  const menu = container.querySelector('[aria-label="Message actions"]')!;
  const thread = [...menu.querySelectorAll("button")].find((b) => b.textContent === "Open thread")!;
  await act(async () => thread.click());
}
it.each([
  {
    name: "known reply root deletion",
    known: true,
    kind: "message_removed",
    id: "root",
  },
  {
    name: "root deletion learned only from target result",
    known: false,
    kind: "message_removed",
    id: "root",
  },
  {
    name: "reply dependency deletion learned only from target result",
    known: false,
    kind: "message_removed",
    id: "another",
  },
  {
    name: "delayed older root revision after edit",
    known: true,
    kind: "message_edited",
    id: "root",
  },
])(
  "rejects a pending thread after $name without discarding authored frozen input",
  async (c) => {
    let release: (v: any) => void = () => {};
    const currentRoot = {
      ...dependencyRoot,
      revision: 2,
      body: "Current authorized root",
    };
    state.thread = vi.fn((path: string) =>
      path.endsWith("/root/thread")
        ? Promise.resolve({ root: currentRoot, messages: [] })
        : new Promise((r) => (release = r)),
    );
    state.rows = c.known ? [dependencyReply] : [];
    if (!c.known) state.target = "reply";
    await act(async () => root.render(<NativeConversation />));
    if (c.known) await openReplyThread();
    expect(state.thread).toHaveBeenCalledOnce();
    const frozen = Object.freeze({
      clientMessageId: "frozen",
      body: "Authored survives",
      replyToId: "root",
      mentionIds: ["person"],
      mentionAll: false,
    });
    const threadScope = { ...dependencyScope, threadRootId: "root" };
    await act(async () => {
      writeDraft(dependencyScope, {
        body: frozen.body,
        replyToId: "root",
        pendingPayload: frozen,
      });
      writeDraft(threadScope, {
        body: "Authored thread survives",
        replyToId: "root",
        pendingPayload: frozen,
      });
    });
    state.events = [{ kind: c.kind, messageId: c.id }];
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(readDraft(dependencyScope).body).toBe(frozen.body);
    expect(readDraft(dependencyScope).pendingPayload).toBe(frozen);
    expect(readDraft(dependencyScope).replyToId).toBe(
      c.id === "root" ? "" : "root",
    );
    await act(async () =>
      release({
        root: dependencyRoot,
        messages: [
          dependencyReply,
          {
            ...dependencyReply,
            id: "another",
            body: "Invalidated reply dependency",
          },
        ],
      }),
    );
    expect(container.textContent).not.toContain("Invalidated private root");
    expect(container.textContent).not.toContain("Invalidated reply dependency");
    expect(readDraft(dependencyScope).pendingPayload).toBe(frozen);
    expect(readDraft(threadScope).body).toBe("Authored thread survives");
    expect(readDraft(threadScope).pendingPayload).toBe(frozen);
    if (c.kind === "message_edited") {
      state.events = [];
      state.thread = vi.fn(async () => ({
        root: currentRoot,
        messages: [dependencyReply],
      }));
      await openReplyThread();
      expect(container.textContent).toContain(
        "Reply to Current authorized root",
      );
      expect(readDraft(dependencyScope).body).toBe(frozen.body);
      expect(readDraft(dependencyScope).pendingPayload).toBe(frozen);
    }
  },
);
it("allows a current pending thread through unrelated source invalidation", async () => {
  let release: (v: any) => void = () => {};
  state.rows = [dependencyReply];
  state.thread = vi.fn(() => new Promise((r) => (release = r)));
  await act(async () => root.render(<NativeConversation />));
  await openReplyThread();
  await act(async () =>
    writeDraft(dependencyScope, { body: "Unrelated authored draft" }),
  );
  state.events = [{ kind: "message_removed", messageId: "unrelated" }];
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  await act(async () =>
    release({
      root: { ...dependencyRoot, body: "Current unrelated thread" },
      messages: [dependencyReply],
    }),
  );
  expect(container.textContent).toContain("Reply to Current unrelated thread");
  expect(readDraft(dependencyScope).body).toBe("Unrelated authored draft");
});

it("hydrates a confirmed thread reply and retires send despite a later thread GET outage", async () => {
  state.rows = [dependencyRoot];
  state.loseFirstPost = false;
  let releaseHistory: () => void = () => {};
  state.thread = vi
    .fn()
    .mockResolvedValueOnce({ root: dependencyRoot, messages: [] })
    .mockImplementationOnce(async () => {
      state.events = [
        { kind: "message_created", messageId: dependencyReply.id },
      ];
      state.metadataGate = new Promise((r) => (releaseHistory = r));
      return {
        root: dependencyRoot,
        messages: [{ ...dependencyReply, body: "Confirmed thread text" }],
      };
    })
    .mockImplementationOnce(async () => {
      state.events = [];
      return {
        root: dependencyRoot,
        messages: [{ ...dependencyReply, body: "Confirmed thread text" }],
      };
    })
    .mockRejectedValueOnce(Error("Thread GET unavailable"));
  await act(async () => root.render(<NativeConversation />));
  await openReplyThread();
  async function send(body: string) {
    const input = [
      ...container.querySelectorAll<HTMLTextAreaElement>(
        'textarea[aria-label="Message"]',
      ),
    ].at(-1)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(input, body);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      [...container.querySelectorAll("button")]
        .filter((b) => b.textContent === "Send")
        .at(-1)!
        .click(),
    );
  }
  await send("Confirmed thread text");
  await act(async () => {
    state.metadataGate = null;
    releaseHistory();
  });
  expect(
    container.querySelector('[aria-label="Thread"]')?.textContent,
  ).toContain("Confirmed thread text");
  expect(state.thread).toHaveBeenCalledTimes(3);
  expect(state.posts).toHaveLength(1);
  await send("Second confirmed thread text");
  expect(state.posts).toHaveLength(2);
  expect(
    [
      ...container.querySelectorAll<HTMLTextAreaElement>(
        'textarea[aria-label="Message"]',
      ),
    ].at(-1)?.value,
  ).toBe("");
  expect(container.textContent).not.toContain("Retry same message");
});

it.each(["message_edited", "message_removed", "message_created"])(
  "retains an ordinary incoming reply but invalidates a loaded thread on %s with changed source",
  async (kind) => {
    state.rows = [dependencyRoot];
    state.thread = vi
      .fn()
      .mockResolvedValue({ root: dependencyRoot, messages: [dependencyReply] });
    await act(async () => root.render(<NativeConversation />));
    await openReplyThread();
    expect(container.querySelector('[aria-label="Thread"]')).toBeTruthy();
    const incoming = {
      ...dependencyReply,
      id: "incoming",
      sequence: 3,
      body: "New authorized incoming reply",
    };
    state.thread = vi.fn().mockResolvedValue({
      root: dependencyRoot,
      messages: [dependencyReply, incoming],
    });
    state.events = [{ kind: "message_created", messageId: "incoming" }];
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(
      container.querySelector('[aria-label="Thread"]')?.textContent,
    ).toContain(incoming.body);
    state.events = [{ kind, messageId: "incoming" }];
    state.thread = vi.fn().mockResolvedValue({
      root: dependencyRoot,
      messages: [
        dependencyReply,
        { ...incoming, revision: 2, body: "Changed source" },
      ],
    });
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(container.querySelector('[aria-label="Thread"]')).toBeNull();
  },
);

it("loads older thread replies with the server cursor, oldest first, holding the reader's position (T009.02/T009.04)", async () => {
  const reply = (n: number) => ({
    ...dependencyReply,
    id: "reply" + n,
    sequence: n + 1,
    body: "Thread reply " + n,
  });
  state.rows = [dependencyRoot];
  state.thread = vi.fn(async (path: string) => {
    if (path.endsWith("/messages/root/thread"))
      // Newest first, as the server sends it, with an older page available.
      return { root: dependencyRoot, messages: [reply(3), reply(2)], cursor: "older key", hasMore: true };
    if (path.endsWith("/messages/root/thread?cursor=older%20key"))
      return { root: dependencyRoot, messages: [reply(1)], cursor: "end", hasMore: false };
    throw Error("unexpected " + path);
  });
  await act(async () => root.render(<NativeConversation />));
  await openReplyThread();
  const sheet = () => container.querySelector('[aria-label="Thread"]')!;
  const order = () =>
    [1, 2, 3]
      .map((n) => [n, sheet().textContent!.indexOf("Thread reply " + n)] as const)
      .filter(([, at]) => at >= 0)
      .sort((a, b) => a[1] - b[1])
      .map(([n]) => n);
  expect(order()).toEqual([2, 3]);
  expect(state.list.data.map((m: { id: string }) => m.id)).toEqual(["reply2", "reply3"]);
  expect(state.list.maintainVisibleContentPosition).toEqual({ minIndexForVisible: 0 });
  const older = [...sheet().querySelectorAll("button")].find((b) => b.textContent === "Load older replies")!;
  expect(older).toBeTruthy();
  await act(async () => older.click());
  expect(order()).toEqual([1, 2, 3]);
  expect(
    [...sheet().querySelectorAll("button")].some((b) => b.textContent === "Load older replies"),
  ).toBe(false);
});

it("closes the thread when its older-reply cursor is rejected (QA-009-02)", async () => {
  state.rows = [dependencyRoot];
  state.thread = vi.fn(async (path: string) => {
    if (path.endsWith("/messages/root/thread"))
      return { root: dependencyRoot, messages: [dependencyReply], cursor: "k", hasMore: true };
    throw Object.assign(Error("Permissions or history changed."), { status: 409 });
  });
  await act(async () => root.render(<NativeConversation />));
  await openReplyThread();
  const older = [...container.querySelector('[aria-label="Thread"]')!.querySelectorAll("button")]
    .find((b) => b.textContent === "Load older replies")!;
  await act(async () => older.click());
  expect(container.querySelector('[aria-label="Thread"]')).toBeNull();
});

it("follows the open chat on the v2 company socket and reloads on its hints (T015)", async () => {
  const { client } = await import("./client");
  const lease = fakeLease("open");
  realtime.lease = lease;
  await act(async () => root.render(createElement(NativeConversation)));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(lease.rooms.has("chat")).toBe(true);
  const syncs = () =>
    vi.mocked(client.request).mock.calls.filter(([path]) => String(path).includes("/sync")).length;
  const before = syncs();
  await act(async () => {
    lease.rooms.get("chat")!({
      kind: "changed",
      conversationId: "chat",
      eventId: "e1",
      eventSequence: 1,
      eventKind: "message_created",
    });
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(syncs()).toBeGreaterThan(before);
  // Another room's hint does not reload this chat.
  const after = syncs();
  await act(async () => {
    lease.rooms.get("chat")!({ kind: "changed", conversationId: "other", eventId: "e2", eventSequence: 2 });
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(syncs()).toBe(after);
  await act(async () => root.render(createElement("div")));
  expect(lease.rooms.size).toBe(0);
  expect(lease.release).toHaveBeenCalledTimes(1);
});

it("falls back to the v1 room stream when the company socket is unavailable (T015)", async () => {
  const { client } = await import("./client");
  const urls: string[] = [];
  class FakeSocket {
    onmessage?: unknown;
    onclose?: unknown;
    onerror?: unknown;
    constructor(url: string) {
      urls.push(url);
    }
    close() {}
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  Object.assign(client, { token: "token" });
  try {
    const lease = fakeLease("open");
    realtime.lease = lease;
    await act(async () => root.render(createElement(NativeConversation)));
    expect(urls).toEqual([]);
    await act(async () => {
      for (const listener of lease.statuses) listener("unavailable");
    });
    expect(urls).toEqual(["wss://fixture.test/api/companies/company/conversations/chat/stream"]);
    expect(lease.release).toHaveBeenCalledTimes(1);
    expect(lease.rooms.size).toBe(0);
    // A server already known to lack v2 goes straight to v1.
    realtime.lease = fakeLease("unavailable");
    await act(async () => root.render(createElement("div")));
    await act(async () => root.render(createElement(NativeConversation)));
    expect(urls).toHaveLength(2);
  } finally {
    Object.assign(client, { token: undefined });
    vi.unstubAllGlobals();
  }
});

const rejectedReplay = (reason: string, message = "Replay position is no longer valid.") =>
  Object.assign(new (NativeApiError as any)(message), { status: 409, code: "refetch_required", reason });
const chatScope = { serverOrigin: "https://fixture.test", companyId: "company", userId: "person", conversationId: "chat" };
const replayRow = (id: string, sequence: number, body: string) => ({
  id, sequence, body, revision: 1, senderId: "other", createdAt: "2026-10-10T12:00:00Z",
  removed: false, replyToId: "", mediaIds: [],
});
const requested = () => (client.request as any).mock.calls.map((call: unknown[]) => call[0] as string);

// T016.03: a remounted room resumes from its applied checkpoint (memory only).
it("resumes a remounted room from its applied checkpoint instead of a new snapshot", async () => {
  state.rows = [replayRow("r1", 1, "Checkpointed update")];
  await act(async () => root.render(<NativeConversation />));
  expect(container.textContent).toContain("Checkpointed update");
  act(() => root.unmount());
  (client.request as any).mockClear();
  root = createRoot(container);
  await act(async () => root.render(<NativeConversation />));
  expect(container.textContent).toContain("Checkpointed update");
  const paths = requested();
  expect(paths.some((p: string) => p.endsWith("/messages"))).toBe(false);
  expect(paths.some((p: string) => p.includes("/sync?cursor=events&include=messages"))).toBe(true);
  // Logout or company switch clears drafts, and with them the checkpoint.
  act(() => root.unmount());
  clearAllDrafts();
  (client.request as any).mockClear();
  root = createRoot(container);
  await act(async () => root.render(<NativeConversation />));
  expect(requested().some((p: string) => p.endsWith("/messages"))).toBe(true);
});

// T016.04: an out-of-scope replay position clears and re-snapshots at once.
it("answers a rejected replay position with an immediate authorized snapshot", async () => {
  state.rows = [replayRow("before", 1, "Before rejoin")];
  writeDraft(
    { serverOrigin: "https://fixture.test", companyId: "company", userId: "person", conversationId: "chat" },
    { body: "unsent" },
  );
  await act(async () => root.render(<NativeConversation />));
  expect(container.textContent).toContain("Before rejoin");
  state.rows = [replayRow("after", 9, "After rejoin")];
  state.syncFailures = [rejectedReplay("membership_changed", "Replay position is no longer valid.")];
  (client.request as any).mockClear();
  await act(async () => {
    vi.advanceTimersByTime(15000);
  });
  await act(async () => {
    vi.advanceTimersByTime(1);
  });
  expect(container.textContent).toContain("After rejoin");
  expect(container.textContent).not.toContain("Before rejoin");
  expect(container.textContent).not.toContain("Replay position is no longer valid.");
  // A fresh snapshot (this fixture server has no snapshot cursor, so the
  // legacy bootstrap reads the page around its event drain).
  expect(requested().filter((p: string) => p.endsWith("/messages")).length).toBeGreaterThan(0);
  expect(
    readDraft({ serverOrigin: "https://fixture.test", companyId: "company", userId: "person", conversationId: "chat" }).body,
  ).toBe("");
});

// Review fix 1(b): a position-only rejection that reaches the screen (for
// example a replica with another key) re-snapshots but never clears drafts.
it("re-snapshots after a position-only rejection without clearing drafts", async () => {
  state.snapshotCursor = "events";
  state.rows = [replayRow("before", 1, "Before hop")];
  writeDraft(chatScope, { body: "keep me" });
  await act(async () => root.render(<NativeConversation />));
  state.rows = [replayRow("after", 2, "After hop")];
  // The engine re-snapshots once itself; the second rejection reaches the screen.
  state.syncFailures = [rejectedReplay("cursor_invalid"), rejectedReplay("cursor_invalid")];
  await act(async () => {
    vi.advanceTimersByTime(15000);
  });
  await act(async () => {
    vi.advanceTimersByTime(1);
  });
  expect(state.syncFailures).toHaveLength(0);
  expect(container.textContent).toContain("After hop");
  expect(container.textContent).not.toContain("Replay position is no longer valid.");
  expect(readDraft(chatScope).body).toBe("keep me");
  expect(state.w.invalidatePrivateViews).not.toHaveBeenCalled();
});

// Review fix 2: the one immediate re-snapshot is per room and resets when the
// room changes, so a failed re-snapshot in one room cannot suppress another's.
it("gives each room its own immediate re-snapshot after a replay rejection", async () => {
  state.rows = [replayRow("first", 1, "First room")];
  await act(async () => root.render(<NativeConversation />));
  state.syncFailures = [rejectedReplay("policy_changed", "First rejection"), rejectedReplay("policy_changed", "Second rejection")];
  await act(async () => {
    vi.advanceTimersByTime(15000);
  });
  await act(async () => {
    vi.advanceTimersByTime(1);
  });
  // The re-snapshot was rejected too: shown, and not retried in a loop.
  expect(container.textContent).toContain("Second rejection");
  state.syncFailures = [rejectedReplay("policy_changed", "Third rejection")];
  state.rows = [replayRow("second", 1, "Second room")];
  state.w = { ...state.w, selected: "other" };
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    vi.advanceTimersByTime(1);
  });
  expect(state.syncFailures).toHaveLength(0);
  expect(container.textContent).not.toContain("Third rejection");
  expect(container.textContent).toContain("Second room");
});

// T017: delivery receipts, read sync and seen-by.
const ownRow = (id: string, sequence: number, senderId = "person") => ({
  id, sequence, body: "Receipt " + id, revision: 1, senderId, createdAt: "2026-12-15T08:00:00Z",
  removed: false, replyToId: "", mediaIds: [],
});
const receiptPosts = () =>
  state.receiptCalls.filter((c) => c.method === "POST" && c.path === "/companies/company/connect/v2/receipts");
const seenByReads = () => state.receiptCalls.filter((c) => c.path === "/companies/company/conversations/chat/receipts");
const receiptIcon = (label: string) => container.querySelector(`[role="img"][aria-label="${label}"] [data-testid="message-receipt-icon"]`);

it("reports applied messages as delivered for this device without marking them read (T017.01/.02)", async () => {
  state.w = { ...state.w, device: "phone-1" };
  state.rows = [ownRow("a", 1, "other"), ownRow("b", 2, "other")];
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100);
  });
  expect(receiptPosts().map((c) => c.body)).toEqual([
    { deviceId: "phone-1", conversationId: "chat", applied: 2 },
  ]);
  // Delivered is not read: nothing was viewed at the latest position.
  expect(state.reads).toEqual([]);
  // A repeated poll with nothing new sends no second receipt.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15000);
  });
  expect(receiptPosts()).toHaveLength(1);
});

it("sends no delivery receipt without a registered device", async () => {
  state.rows = [ownRow("a", 1, "other")];
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(receiptPosts()).toEqual([]);
});

it("refetches the room when another device of this user reads, and seen-by when receipts change (T017.04)", async () => {
  state.kind = "dm";
  state.rows = [ownRow("mine", 3)];
  state.receiptView = { available: true, members: [{ userId: "peer", read: 0, delivered: 3 }] };
  const lease = fakeLease("open");
  // A reused shared socket: its last frame is the baseline.
  (lease.connection as any).sync = { readRevision: 1, receiptRevision: 1 };
  realtime.lease = lease;
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(receiptIcon("Delivered")).not.toBeNull();
  const emit = (sync: unknown) => act(async () => {
    for (const listener of lease.syncs) listener(sync);
    await vi.advanceTimersByTimeAsync(10);
  });
  // Read on another device: the first frame after reusing the socket is a
  // real change against the socket's last frame, and this device refetches.
  const meta = state.metadataReads;
  await emit({ readRevision: 2, receiptRevision: 1 });
  expect(state.metadataReads).toBe(meta + 1);
  // The same revisions again are no change.
  await emit({ readRevision: 2, receiptRevision: 1 });
  expect(state.metadataReads).toBe(meta + 1);
  // The peer read the message: seen-by is refetched and shown.
  state.receiptView = { available: true, members: [{ userId: "peer", read: 3, delivered: 3 }] };
  const before = seenByReads().length;
  await emit({ readRevision: 2, receiptRevision: 2 });
  expect(seenByReads()).toHaveLength(before + 1);
  expect(receiptIcon("Seen")).not.toBeNull();
  expect(receiptIcon("Delivered")).toBeNull();
  await act(async () => root.render(createElement("div")));
  expect(lease.syncs.size).toBe(0);
});

it("shows per-message sent, delivered and seen ticks on eligible own messages", async () => {
  state.kind = "dm";
  state.rows = [ownRow("seen", 1), ownRow("delivered", 2), ownRow("sent", 3), ownRow("peer", 4, "other"), { ...ownRow("removed", 5), removed: true }];
  state.receiptView = { available: true, members: [{ userId: "peer", read: 1, delivered: 2 }] };
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(container.querySelectorAll('[data-testid="message-receipt-icon"]')).toHaveLength(3);
  expect(receiptIcon("Sent")?.getAttribute("src")).toBe(checkIcon);
  expect(receiptIcon("Sent")?.getAttribute("data-tint")).toBe(colors.secondary);
  expect(receiptIcon("Delivered")?.getAttribute("src")).toBe(checkCheckIcon);
  expect(receiptIcon("Delivered")?.getAttribute("data-tint")).toBe(colors.secondary);
  expect(receiptIcon("Seen")?.getAttribute("src")).toBe(checkCheckIcon);
  expect(receiptIcon("Seen")?.getAttribute("data-tint")).toBe(colors.receiptSeen);
});

it("hides stale receipt ticks on a blocked conversation before any receipt refresh", async () => {
  state.kind = "dm";
  state.rows = [ownRow("mine", 1)];
  state.receiptView = { available: true, members: [{ userId: "peer", read: 1, delivered: 1 }] };
  const lease = fakeLease("open");
  (lease.connection as any).sync = { readRevision: 1, receiptRevision: 1 };
  realtime.lease = lease;
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(receiptIcon("Seen")).not.toBeNull();
  state.postingBlocked = true;
  const before = seenByReads().length;
  await act(async () => {
    for (const listener of lease.syncs) listener({ readRevision: 2, receiptRevision: 1 });
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(seenByReads()).toHaveLength(before);
  expect(container.querySelector('[data-testid="message-receipt-icon"]')).toBeNull();
});

it("fences receipt ticks by the current viewer and privacy epoch", async () => {
  state.kind = "dm";
  state.rows = [ownRow("mine", 1)];
  state.receiptView = { available: true, members: [{ userId: "peer", read: 1, delivered: 1 }] };
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(receiptIcon("Seen")).not.toBeNull();
  let resolveReceipt!: () => void;
  state.receiptGate = new Promise<void>((resolve) => { resolveReceipt = resolve; });
  state.w = { ...state.w, policyEpoch: 2 };
  await act(async () => root.render(<NativeConversation />));
  expect(container.querySelector('[data-testid="message-receipt-icon"]')).toBeNull();
  await act(async () => {
    resolveReceipt();
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(receiptIcon("Seen")).not.toBeNull();
});

it("never asks for seen-by in channels or public rooms (T017.03)", async () => {
  state.kind = "channel";
  state.rows = [ownRow("mine", 1)];
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(seenByReads()).toEqual([]);
  expect(container.querySelector('[data-testid="message-receipt-icon"]')).toBeNull();
});

it("shows an announcement channel read-only when the server denies posting (T019.03)", async () => {
  state.kind = "channel";
  state.announcement = true;
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(container.textContent).toContain("Announcement channel");
  expect(container.textContent).toContain("Company news");
  expect(container.textContent).toContain(
    "This is an announcement channel. Only its owner and moderators post here.",
  );
  expect(container.querySelector('[aria-label="Audio call"]')).toBeNull();
});

it("labels a channel shared outside the company and its external authors (T052.02)", async () => {
  state.kind = "channel";
  state.externalShared = true;
  state.rows = [{ ...ownRow("quote", 1), senderId: "xguest_1", external: { name: "Vera Vendor", organization: "Vendor Ltd" } }];
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(container.textContent).toContain("Shared externally");
  expect(container.textContent).toContain("People outside your company can read this channel");
  expect(container.textContent).toContain("Vera Vendor");
  expect(container.textContent).toContain("External · Vendor Ltd");
  expect(container.textContent).not.toContain("Company member");
  expect(container.querySelector('[aria-label^="Vera Vendor (External · Vendor Ltd): "]')).not.toBeNull();
});

it("shows nothing when the server says receipts are unavailable (opt-out or blocked)", async () => {
  state.kind = "dm";
  state.rows = [ownRow("mine", 1)];
  state.receiptView = { available: false, reason: "opted_out", members: [] };
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(seenByReads()).toHaveLength(1);
  expect(container.querySelector('[data-testid="message-receipt-icon"]')).toBeNull();
});

it("opens files and boards from the conversation menu and a board link (T048)", async () => {
  state.w = { ...state.w, conversations: [{ id: "chat" }] };
  state.rows = [
    { ...ownRow("a", 1, "other"), body: "Plan: https://fixture.test/#connect?company=company&conversation=chat&board=brd_1" },
  ];
  await act(async () => root.render(<NativeConversation />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Conversation menu"]')!.click());
  const open = [...container.querySelectorAll("button")].find((b) => b.textContent === "Files and boards")!;
  await act(async () => open.click());
  expect(container.querySelector('section[aria-label="Files and boards"] [data-knowledge="chat:"]')).not.toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('section[aria-label="Files and boards"] button')!.click());
  expect(container.querySelector("[data-knowledge]")).toBeNull();
  const link = [...container.querySelectorAll("button")].find((b) => b.textContent === "Open linked board")!;
  await act(async () => link.click());
  expect(container.querySelector('[data-knowledge="chat:brd_1"]')).not.toBeNull();
});

it("shows fixed receipt and last-seen policies in direct conversation details", async () => {
  state.kind = "dm";
  await act(async () => root.render(<NativeConversation />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Conversation menu"]')!.click());
  const details = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Details"))!;
  await act(async () => details.click());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(container.textContent).toContain("Read receipts");
  expect(container.textContent).toContain("Last seen");
  expect(container.textContent).toContain("Always on. People in direct messages and groups of up to 8");
  expect(container.textContent).toContain("Always on. While you are offline");
  expect([...container.querySelectorAll("button")].some((b) => /sharing read receipts|share read receipts|sharing last seen|share last seen/i.test(b.textContent ?? ""))).toBe(false);
  expect(state.receiptCalls.some((c) => c.path.endsWith("/receipts/preference"))).toBe(false);
  expect(vi.mocked(client.request).mock.calls.some(([path]) => path.endsWith("/presence/preference"))).toBe(false);
});

it("reloads on the first read frame when the socket has no baseline yet (T017.04)", async () => {
  state.rows = [ownRow("a", 1, "other")];
  const lease = fakeLease("open");
  realtime.lease = lease;
  await act(async () => root.render(<NativeConversation />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  const meta = state.metadataReads;
  await act(async () => {
    for (const listener of lease.syncs) listener({ readRevision: 1, receiptRevision: 0 });
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(state.metadataReads).toBe(meta + 1);
});

// T022: thread closure after root removal, and the explicit message jump.
const t022Row = (n: number) => ({
  id: "m" + n,
  conversationId: "chat",
  sequence: n,
  revision: 1,
  body: "Message " + n,
  senderId: "peer",
  createdAt: "2026-10-10T12:00:00Z",
  removed: false,
  replyToId: "",
  mediaIds: [],
});
const sheet = (title: string) => container.querySelector(`[aria-label="${title}"]`);
const buttonIn = (el: Element | null, text: string) =>
  [...(el?.querySelectorAll("button") ?? [])].find((b) => b.textContent === text);

it("closes the thread with a notice once the scoped read confirms its root was removed (T022)", async () => {
  state.rows = [dependencyRoot];
  state.thread = vi.fn().mockResolvedValue({ root: dependencyRoot, messages: [dependencyReply] });
  await act(async () => root.render(<NativeConversation />));
  await openReplyThread();
  expect(sheet("Thread")?.textContent).toContain("Loaded reply");
  state.rows = [{ ...dependencyRoot, removed: true, body: "", revision: 2 }];
  state.thread = vi.fn().mockResolvedValue({
    root: { ...dependencyRoot, removed: true, body: "", revision: 2 },
    messages: [],
  });
  state.events = [{ kind: "message_removed", messageId: "root" }];
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  expect(sheet("Thread")).toBeNull();
  expect(sheet("Thread closed")?.textContent).toContain(
    "This thread is closed because its first message was removed.",
  );
  expect(container.textContent).not.toContain("Loaded reply");
});

it("tells a thread the reader lost from a removed root (T022 fix round)", async () => {
  state.rows = [dependencyRoot];
  // Outside the reader's history: the thread read and the anchor are 404.
  state.thread = vi.fn().mockRejectedValue(Object.assign(Error("This resource was not found."), { status: 404 }));
  await act(async () => root.render(<NativeConversation />));
  await openReplyThread();
  await act(async () => {});
  expect(sheet("Thread")).toBeNull();
  expect(sheet("Thread unavailable")?.textContent).toContain("This thread is not available to you.");
  expect(container.textContent).not.toContain("first message was removed");
  // The anchor still shows the root, as removed: the closed notice.
  state.anchors = { root: { messageId: "root", conversationId: "chat", sequence: 1, removed: true, replyToId: "" } };
  await act(async () => buttonIn(sheet("Thread unavailable"), "Close")?.click());
  await openReplyThread();
  await act(async () => {});
  expect(sheet("Thread closed")?.textContent).toContain("first message was removed");
});

// G-SHELL-C08: one refused room no longer clears the whole app, so the chat empties itself.
it.each([403, 404])("shows nothing of a room that the server refuses with %i", async (status) => {
  state.rows = [dependencyRoot];
  state.thread = vi.fn().mockResolvedValue({ root: dependencyRoot, messages: [dependencyReply] });
  await act(async () => root.render(<NativeConversation />));
  await openReplyThread();
  await act(async () => void writeDraft(chatScope, { body: "Unsent secret" }));
  expect(sheet("Thread")?.textContent).toContain("Loaded reply");
  state.roomFailure = Object.assign(Error("Refused by the server."), { status });
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  await act(async () => {});
  expect(container.textContent).toContain("This is not available any more.");
  expect(container.textContent).not.toContain("Site");
  expect(container.textContent).not.toContain(dependencyRoot.body);
  expect(container.textContent).not.toContain("Loaded reply");
  expect(container.querySelector("textarea")).toBeNull();
  expect(sheet("Thread")).toBeNull();
  expect(readDraft(chatScope).body).toBe("");
  // The access came back.
  state.roomFailure = null;
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  await act(async () => {});
  expect(container.textContent).toContain(dependencyRoot.body);
  expect(container.textContent).not.toContain("This is not available any more.");
});

it("keeps the room and the draft when the server fails, or refuses only one thread", async () => {
  state.rows = [dependencyRoot];
  state.thread = vi.fn().mockRejectedValue(Object.assign(Error("No access to this thread."), { status: 403 }));
  await act(async () => root.render(<NativeConversation />));
  await act(async () => void writeDraft(chatScope, { body: "Unsent text" }));
  await openReplyThread();
  await act(async () => {});
  expect(container.textContent).toContain("No access to this thread.");
  state.roomFailure = Object.assign(Error("Company server is unavailable."), { status: 503 });
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  expect(container.textContent).toContain("Company server is unavailable.");
  expect(container.textContent).toContain(dependencyRoot.body);
  expect(readDraft(chatScope).body).toBe("Unsent text");
});

it("opens an unloaded link in the thread view and jumps to it in the conversation on request (T022.04)", async () => {
  state.rows = [t022Row(9), t022Row(10)];
  state.olderRows = [5, 6, 7, 8].map(t022Row);
  state.anchors = { m5: { messageId: "m5", conversationId: "chat", sequence: 5, removed: false, replyToId: "" } };
  state.thread = vi.fn(async (path: string) => {
    if (path.endsWith("/messages/m5/thread")) return { root: t022Row(5), messages: [] };
    throw Error("unexpected " + path);
  });
  state.target = "m5";
  await act(async () => root.render(<NativeConversation />));
  expect(state.olderReads).toBe(0);
  const show = buttonIn(sheet("Thread"), "Show in conversation");
  expect(show).toBeTruthy();
  await act(async () => show!.click());
  await act(async () => vi.advanceTimersByTimeAsync(10));
  expect(state.olderReads).toBe(1);
  // Newest first: m10, m9, m8, m7, m6, m5.
  expect(state.jumps.at(-1)).toBe(5);
  expect(container.textContent).not.toContain("Finding the message");
  expect(container.textContent).not.toContain("not available");
});

it("says plainly when a jump target is not available (T022.04)", async () => {
  state.rows = [t022Row(9)];
  state.thread = vi.fn(async () => ({ root: t022Row(4), messages: [] }));
  state.target = "m4";
  await act(async () => root.render(<NativeConversation />));
  await act(async () => buttonIn(sheet("Thread"), "Show in conversation")!.click());
  await act(async () => vi.advanceTimersByTimeAsync(10));
  expect(container.textContent).toContain("This message is not available.");
  expect(state.jumps).toEqual([]);
});
