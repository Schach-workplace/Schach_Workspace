// @vitest-environment happy-dom
// D-SHELL-01: an opened chat stays readable without internet: what is kept, for whom, and what the page shows of it.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { SavedMessages } from "./SavedMessages";
import { useKeepChat, useSavedChat } from "./useSavedChat";

const store = vi.hoisted(() => ({ isFor: vi.fn(), save: vi.fn(), read: vi.fn() }));
vi.mock("../../shell/savedData", () => ({ savedData: store }));
vi.mock("../../../client", () => ({ client: { endpoint: "https://fixture.test" } }));
vi.mock("../../../ui/icons", () => ({ icons: new Proxy({}, { get: () => () => null }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  type ListProps = { data: any[]; renderItem: (row: any) => ReactNode; ListHeaderComponent?: ReactNode; ListFooterComponent?: ReactNode };
  return {
    ...web,
    FlatList: ({ data, renderItem, ListHeaderComponent, ListFooterComponent }: ListProps) =>
      createElement("ul", {}, ListHeaderComponent, ...data.map((item, index) => createElement("li", { key: item.id }, renderItem({ item, index }))), ListFooterComponent),
  };
});

const room = { company: "co", conversation: "c1", userId: "me" };
const open = { id: "c1", kind: "dm" } as Conversation;
const message = (id: string, more: Partial<Message> = {}) =>
  ({
    id, conversationId: "c1", body: `Words ${id}`, senderId: "asha", sequence: 1, revision: 1, removed: false,
    mediaIds: [], replyToId: "", createdAt: "2026-12-24T10:00:00Z", ...more,
  }) as Message;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-25T10:00:00Z") });
  vi.clearAllMocks();
  store.isFor.mockReturnValue(true);
  store.save.mockResolvedValue(true);
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});
const show = (node: ReactNode) => act(async () => root.render(node));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

type History = Parameters<typeof useKeepChat>[1];
function Keeper({ history }: { history: History }) {
  useKeepChat(room, history);
  return null;
}
const history = (more: Partial<History> = {}): History => ({ conversation: open, messages: [message("1")], hasMore: false, ...more });

it("keeps the messages of an open chat, without the name of a file", async () => {
  const photo = message("2", { body: "site.jpg", mediaIds: ["p"], images: [{ id: "p", fileName: "site.jpg" }] as Message["images"] });
  const guest = message("3", { external: { name: "Ravi" } as Message["external"] });
  await show(<Keeper history={history({ messages: [message("1"), photo, guest], hasMore: true })} />);
  await wait(0);
  const [page, { rows }, id, cut] = store.save.mock.calls[0];
  expect([page, id, cut]).toEqual(["chat", "c1", true]);
  expect(rows.map((one: { body: string }) => one.body)).toEqual(["Words 1", "", "Words 3"]);
  expect(rows[2].senderName).toBe("Ravi");
});

it("keeps nothing without access, without messages, or when the store belongs to another company", async () => {
  await show(<Keeper history={history({ conversation: null })} />);
  await wait(5000);
  await show(<Keeper history={history({ messages: [] })} />);
  await wait(5000);
  store.isFor.mockReturnValue(false);
  await show(<Keeper history={history()} />);
  await wait(5000);
  expect(store.save).not.toHaveBeenCalled();
});

it("does not write for every message of a busy chat, and never after the chat was refused", async () => {
  await show(<Keeper history={history()} />);
  await wait(0);
  for (const id of ["2", "3", "4"]) await show(<Keeper history={history({ messages: [message(id)] })} />);
  await wait(1000);
  expect(store.save).toHaveBeenCalledTimes(1);
  await wait(3000);
  expect(store.save).toHaveBeenCalledTimes(2);
  expect(store.save.mock.calls[1][1].rows[0].id).toBe("4");
  await show(<Keeper history={history({ messages: [message("5")] })} />);
  await show(<Keeper history={history({ conversation: null, messages: [] })} />);
  await wait(5000);
  expect(store.save).toHaveBeenCalledTimes(2);
});

it("reads only while it is asked to, and nothing of another company", async () => {
  function Reader({ on }: { on: boolean }) {
    const copy = useSavedChat(room, on);
    return createElement("p", {}, copy === undefined ? "looking" : copy === null ? "nothing" : "found");
  }
  store.read.mockResolvedValue({ data: { rows: [] }, savedAt: 1, cut: false });
  await show(<Reader on={false} />);
  expect(store.read).not.toHaveBeenCalled();
  await show(<Reader on />);
  expect(host.textContent).toBe("found");
  await show(<Reader on={false} />);
  store.isFor.mockReturnValue(false);
  store.read.mockClear();
  await show(<Reader on />);
  expect(host.textContent).toBe("nothing");
  expect(store.read).not.toHaveBeenCalled();
});

it("shows names, days and what is missing, and offers nothing that needs the server", async () => {
  const rows = [
    { ...message("1"), createdAt: "2026-12-23T10:00:00Z" },
    { ...message("2", { removed: true, body: "" }) },
    { ...message("3", { body: "" }), filesLeftOut: true },
    { ...message("4", { format: "meeting-invitation", body: "secret-id" }) },
    { ...message("5", { senderId: "gone" }), senderName: "Ravi" },
  ];
  const page = (offline: boolean) => (
    <SavedMessages copy={{ data: { rows }, savedAt: 1, cut: true }} me="me" direct={false} names={{ asha: "Asha" }} offline={offline} />
  );
  await show(page(true));
  for (const words of ["Words 1", "Asha", "Ravi", "Message removed", "Photos and files need internet.", "Meeting invitation. It needs internet.", "Older messages need internet.", "To write, you need internet."])
    expect(host.textContent).toContain(words);
  expect(host.textContent).not.toContain("secret-id");
  expect(host.textContent!.indexOf("Words 5")).toBeLessThan(host.textContent!.indexOf("Words 1"));
  await show(page(false));
  expect(host.textContent).not.toContain("To write, you need internet.");
});

it("shows my waiting messages also when nothing else of the chat is kept", async () => {
  await show(
    <SavedMessages copy={null} me="me" direct names={{}} offline after={createElement("p", {}, "Still waiting")} />,
  );
  expect(host.textContent).toContain("Still waiting");
  expect(host.textContent).toContain("Older messages need internet.");
});
