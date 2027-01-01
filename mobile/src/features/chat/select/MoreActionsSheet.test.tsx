// @vitest-environment happy-dom
// C-CHAT-14: which actions a message has, who has seen it, and the question before it is deleted.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "../../shell/workspaceTypes";
import { textToCopy } from "./messageWords";
import { MoreActionsSheet } from "./MoreActionsSheet";
import { chosenMessages, selectionRights, type SelectionInput } from "./selection";
import { useEditMessage } from "./useEditMessage";

const env = vi.hoisted(() => ({ request: vi.fn(), say: vi.fn(), copy: vi.fn() }));
vi.mock("../../../client", () => ({ client: { endpoint: "https://fixture.test", request: env.request } }));
vi.mock("../../../ui/copyText", () => ({ copyText: env.copy }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, actions, error }: Record<string, ReactNode>) =>
    open ? createElement("section", {}, createElement("h2", {}, title), children, error, actions) : null,
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", () => vi.importActual("react-native-web"));

const message = (more: Partial<Message> = {}): Message => ({
  id: "m1", conversationId: "r", body: "Good work", sequence: 5, revision: 1, removed: false, senderId: "me",
  mediaIds: [], replyToId: "", createdAt: "2026-12-24T06:00:00Z", ...more,
});
const receipts = {
  available: true,
  members: [
    { userId: "aditi", read: 5, delivered: 5 },
    { userId: "dev", read: 2, delivered: 6 },
    { userId: "sam", read: 1, delivered: 1 },
  ],
};
const names = { aditi: "Aditi Rao", dev: "Dev Kulkarni", sam: "Sam Roy", me: "Rohan Mehta" };
const base: SelectionInput = {
  chosen: [message()],
  conversation: { archived: false, permissions: { post: true, call: true, manage: false, editDetails: false, setPostingPolicy: false } },
  members: [{ userId: "me", role: "member" }],
  me: "me", companyRole: "member", readOnly: false, receipts,
};

let root: Root;
let host: HTMLElement;
const onEdit = vi.fn();
const onDone = vi.fn();
const onRefresh = vi.fn(async () => {});
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.request.mockResolvedValue({});
  let clock = Date.parse("2026-12-24T08:00:00Z");
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label^="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const found = find(label);
    if (!found) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    found.click();
  });
const show = (one = message(), more: Partial<SelectionInput> = {}) =>
  act(async () =>
    root.render(
      <MoreActionsSheet
        open message={one} company="c" conversation="r" names={names} receipts={receipts}
        rights={selectionRights({ ...base, chosen: [one], ...more })}
        onRefresh={onRefresh} onEdit={onEdit} onThread={vi.fn()} onClose={vi.fn()} onDone={onDone}
      />,
    ),
  );

describe("the rights", () => {
  it("has Reply and the rest only for one message", () => {
    expect(selectionRights(base)).toEqual({ reply: true, react: true, edit: true, remove: true, seenBy: true, report: false });
    expect(selectionRights({ ...base, chosen: [message(), message({ id: "m2" })] })).toEqual({
      reply: false, react: false, edit: false, remove: false, seenBy: false, report: false,
    });
  });

  it("removes messages of other people only as owner or moderator", () => {
    const chosen = [message({ senderId: "aditi" })];
    expect(selectionRights({ ...base, chosen })).toMatchObject({ edit: false, remove: false, seenBy: false });
    const members = [{ userId: "me", role: "moderator" }];
    expect(selectionRights({ ...base, chosen, members })).toMatchObject({ edit: false, remove: true, seenBy: false });
  });
});

it("keeps the order of the chat and leaves removed messages out", () => {
  const all = [message({ id: "b", sequence: 2 }), message({ id: "a", sequence: 1 }), message({ id: "c", removed: true })];
  expect(chosenMessages(all, ["c", "b", "a"]).map(({ id }) => id)).toEqual(["a", "b"]);
});

it("copies words, never the number of a file", () => {
  const photo = message({ body: "photo1", mediaIds: ["photo1"], images: [{ id: "photo1" }] as Message["images"] });
  expect(textToCopy([photo], names)).toBe("");
  expect(textToCopy([message(), photo, message({ body: "Ready" })], names)).toBe("Good work\nReady");
});

describe("the sheet", () => {
  it.each<[string, Partial<Message>]>([
    ["forwarded", { forwardedFrom: { accessible: false } as Message["forwardedFrom"] }],
    ["automated", { automation: { workflowName: "Daily" } as Message["automation"] }],
    ["of another person", { senderId: "aditi" }],
  ])("has no Edit for a message that is %s", async (_name, more) => {
    await show(message(more));
    expect(find("Edit")).toBeNull();
    expect(find("Copy link")).not.toBeNull();
  });

  it("edits my own message", async () => {
    await show();
    await press("Edit");
    expect(onEdit).toHaveBeenCalledOnce();
  });

  it("shows who has seen my message, and nobody else's", async () => {
    await show();
    await press("Who has seen it");
    expect(host.textContent).toMatch(/Seen.*Aditi Rao.*Received.*Dev Kulkarni/);
    expect(host.textContent).not.toContain("Sam Roy");
    await act(async () => root.render(null));
    await show(message({ id: "m2", senderId: "aditi" }));
    expect(find("Who has seen it")).toBeNull();
  });

  it("reports a message of another person, never my own", async () => {
    await show();
    expect(find("Report")).toBeNull();
    await act(async () => root.render(null));
    await show(message({ id: "m/2", senderId: "aditi" }));
    await press("Report");
    await press("Send report");
    expect(env.request).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Choose a reason.");
    env.request.mockRejectedValueOnce(new Error("Too many tries."));
    await press("Insult or harassment");
    await press("Send report");
    expect(host.textContent).toContain("Too many tries.");
    expect(onDone).not.toHaveBeenCalled();
    env.request.mockResolvedValue({ ok: true });
    await press("Send report");
    expect(env.request).toHaveBeenLastCalledWith("/companies/c/conversations/r/messages/m%2F2/report", "POST", {
      reason: "harassment", details: "",
    });
    expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "done", title: "Report sent" }));
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("copies the link", async () => {
    await show();
    await press("Copy link");
    expect(env.copy).toHaveBeenCalledWith(expect.stringContaining("m1"), "Link", env.say);
  });

  it("asks once before it deletes, and a failure stays in the sheet", async () => {
    env.request.mockRejectedValueOnce(new Error("No connection."));
    await show();
    await press("Delete");
    expect(env.request).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Delete this message?");
    await press("Delete the message");
    expect(host.textContent).toContain("No connection.");
    expect(onDone).not.toHaveBeenCalled();
    await press("Delete the message");
    expect(env.request).toHaveBeenLastCalledWith(
      "/companies/c/conversations/r/messages/m1", "PATCH", { expectedRevision: 1, removed: true },
    );
    expect(onDone).toHaveBeenCalledOnce();
  });
});

describe("changing a message", () => {
  type Hook = ReturnType<typeof useEditMessage>;
  let hook: Hook;
  let newest: Message;
  function Probe({ tell }: { tell: (hook: Hook) => void }) {
    tell(useEditMessage({ company: "c", conversationId: "r", names, newest: () => newest, onRefresh }));
    return null;
  }
  const start = async () => {
    newest = message();
    await act(async () => root.render(<Probe tell={(now) => (hook = now)} />));
    await act(async () => hook.start(newest));
    await act(async () => hook.box!.setText("Very good work"));
  };

  it("sends the new text and ends", async () => {
    await start();
    await act(async () => hook.box!.saveEdit());
    expect(env.request.mock.calls[0][2]).toMatchObject({ body: "Very good work", expectedRevision: 1 });
    expect(hook.box).toBeNull();
  });

  it("loads the new text when somebody changed the message meanwhile", async () => {
    await start();
    env.request.mockRejectedValueOnce(Object.assign(new Error("Changed."), { status: 409 }));
    newest = message({ revision: 2, body: "Good work, all" });
    await act(async () => hook.box!.saveEdit());
    expect(env.say).toHaveBeenCalledWith({ kind: "info", title: "This message was changed", detail: "Check it again." });
    expect(hook.box!.text).toBe("Good work, all");
  });

  it("keeps the text when it could not be sent", async () => {
    await start();
    env.request.mockRejectedValueOnce(new Error("No connection."));
    await act(async () => hook.box!.saveEdit());
    expect(env.say).toHaveBeenCalledWith({ kind: "failed", title: "No connection" });
    expect(hook.box!.text).toBe("Very good work");
  });
});
