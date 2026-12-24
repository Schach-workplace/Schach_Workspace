// @vitest-environment happy-dom
// C-SHELL-05 (M2-T06.2): all waiting and failed messages with their state. The sheet closes when nothing is left.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { offlineStore, type FlushDeps } from "../../../../shared/communication/offline";
import { clearAllDrafts, readDraft, writeDraft } from "../../conversationDrafts";
import { WaitingItemsSheet } from "./WaitingItemsSheet";

const env = vi.hoisted(() => ({
  push: vi.fn(),
  w: {
    company: "c",
    select: vi.fn(),
    conversations: [{ id: "room", title: "Site team" }, { id: "dm", title: "", peerName: "Dev Kulkarni" }],
  },
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("./WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, actions, error }: any) =>
    open ? createElement("section", { role: "dialog", "aria-label": `Sheet ${title}` }, children, error, actions) : null,
}));
vi.mock("../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: 1, large: false }),
  useReduceMotion: () => true,
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return { ...web, Platform: { ...web.Platform, OS: "android" } };
});

const ns = { serverOrigin: "https://fixture.test", companyId: "c", userId: "u" };
const onClose = vi.fn();
let root: Root;
let host: HTMLElement;
const write = (id: string, conversationId: string) =>
  offlineStore.enqueue({ ...ns, conversationId }, { clientMessageId: id, body: "Text " + id, replyToId: "" });
const flush = (send: FlushDeps["send"]) =>
  act(async () => {
    await offlineStore.flush({ scope: ns, checkRoom: async () => ({ access: "ok", canPost: true }), send });
  });
const show = () => act(async () => root.render(<WaitingItemsSheet open onClose={onClose} />));
const rows = () => [...host.querySelectorAll('[data-testid="waiting-item"]')].map((row) => row.textContent);
const press = (label: string, at = 0) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 500); // two taps close together are one double tap
    const found = [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label") === label);
    const button = found.at(at);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  offlineStore.configure(null);
  await offlineStore.attach(ns);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  offlineStore.reset("logout");
  clearAllDrafts();
  vi.useRealTimers();
});

it("shows a failed and a waiting message with their chat and state", async () => {
  await write("a", "room");
  await write("b", "dm");
  await flush(async ({ id }) => {
    throw id === "a" ? Object.assign(new Error("Too long."), { status: 422 }) : Object.assign(new Error("x"), { status: 0 });
  });
  await show();
  expect(rows()).toHaveLength(2);
  expect(rows()[0]).toContain("Text a");
  expect(rows()[0]).toContain("Site team");
  expect(rows()[0]).toContain("Not sent.");
  expect(rows()[0]).toContain("Try again");
  expect(rows()[1]).toContain("Dev Kulkarni");
  expect(rows()[1]).toContain("Waiting");
  expect(rows()[1]).not.toContain("Try again");
  expect(onClose).not.toHaveBeenCalled();
});

it("asks before it deletes, and closes when nothing is left", async () => {
  await write("a", "room");
  await show();
  await press("Delete");
  expect(offlineStore.items()).toHaveLength(1);
  await press("Delete", -1);
  expect(offlineStore.items()).toHaveLength(0);
  expect(onClose).toHaveBeenCalled();
});

it("closes when the messages were sent", async () => {
  await write("a", "room");
  await show();
  await flush(async () => ({}));
  expect(onClose).toHaveBeenCalled();
});

it("puts the text back and opens the chat, but only into an empty message box", async () => {
  const scope = { ...ns, conversationId: "room" };
  await write("a", "room");
  await show();
  writeDraft(scope, { body: "Half a sentence" });
  await press("Edit");
  expect(env.push).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Send or clear the message you are writing");
  writeDraft(scope, { body: "" });
  await press("Edit");
  expect(readDraft(scope).body).toBe("Text a");
  expect(env.w.select).toHaveBeenCalledWith("room");
  expect(env.push).toHaveBeenCalledWith({ pathname: "/chat/[id]", params: { id: "room", company: "c" } });
});
