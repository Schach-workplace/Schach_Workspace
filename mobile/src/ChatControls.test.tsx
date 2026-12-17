// @vitest-environment happy-dom
// T019 review item 6: in an announcement channel readers may not send or
// edit, but may react and remove their own earlier messages (the server's
// room permissions decide).
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import ChatControls from "./ChatControls";

const seen = vi.hoisted(() => ({ canReact: [] as boolean[], canPin: [] as boolean[] }));
function container({ children }: any) {
  return createElement("div", {}, children);
}
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: container,
  ScrollView: container,
  Pressable: ({ children, onPress }: any) => createElement("button", { onClick: onPress }, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  TextInput: ({ accessibilityLabel }: any) => createElement("input", { "aria-label": accessibilityLabel }),
}));
vi.mock("./client", () => ({ client: { request: vi.fn(async () => ({})) } }));
vi.mock("./confirmAction", () => ({ confirmAction: async () => true }));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    company: "c",
    session: { user: { id: "me" } },
    work: { me: { role: "member" }, people: [] },
    setError: () => {},
  }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  PersonAvatar: () => null,
  Action: ({ title, onPress }: any) => createElement("button", { onClick: onPress }, title),
}));
vi.mock("./MessageInteractions", () => ({
  default: ({ canReact, canPin }: { canReact: boolean; canPin: boolean }) => {
    seen.canReact.push(canReact);
    seen.canPin.push(canPin);
    return null;
  },
}));

const message = { id: "m1", senderId: "me", body: "hello", revision: 2, conversationId: "news" } as any;
const channel = (permissions: Record<string, boolean> | undefined) =>
  ({
    id: "news",
    kind: "channel",
    title: "news",
    public: true,
    archived: false,
    version: 1,
    forwarding: "deny",
    postingPolicy: "announcement",
    permissions,
  }) as any;

let root: ReturnType<typeof createRoot> | null = null;
async function render(permissions: Record<string, boolean> | undefined, role = "member", extra = {}) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  seen.canReact = [];
  seen.canPin = [];
  const host = document.createElement("div");
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <ChatControls
        conversation={channel(permissions)}
        members={[{ userId: "me", role, epoch: 1 }]}
        message={{ ...message, ...extra }}
        onRefresh={async () => {}}
        onClose={() => {}}
      />,
    ),
  );
  const texts = [...host.querySelectorAll("button")].map((b) => b.textContent);
  return { texts, canReact: seen.canReact.at(-1), canPin: seen.canPin.at(-1) };
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

it("lets a reader of an announcement channel react and remove their own message, but not edit", async () => {
  const view = await render({ post: false, react: true, removeOwn: true, call: false, manage: false, editDetails: false, setPostingPolicy: false });
  expect(view.canReact).toBe(true);
  expect(view.canPin).toBe(false);
  expect(view.texts).toContain("Remove selected message");
  expect(view.texts).not.toContain("Save edited revision");
});

it("lets a moderator of an announcement channel edit, remove, react and pin", async () => {
  const view = await render(
    { post: true, react: true, removeOwn: true, call: true, manage: true, editDetails: true, setPostingPolicy: true },
    "moderator",
  );
  expect(view.canReact).toBe(true);
  expect(view.canPin).toBe(true);
  expect(view.texts).toEqual(expect.arrayContaining(["Save edited revision", "Remove selected message"]));
});

it("lets the publisher remove a workflow's message but never edit it (T050)", async () => {
  const view = await render(undefined, "member", { automation: { workflowId: "w", workflowName: "Intake" } });
  expect(view.texts).toContain("Remove selected message");
  expect(view.texts).not.toContain("Save edited revision");
});

it("falls back to the send right when an older server omits react and removeOwn", async () => {
  const view = await render({ post: false, manage: false, editDetails: false, setPostingPolicy: false });
  expect(view.canReact).toBe(false);
  expect(view.texts).not.toContain("Remove selected message");
});
