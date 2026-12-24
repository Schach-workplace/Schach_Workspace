// @vitest-environment happy-dom
// C-CHAT-05 and C-CHAT-06: the message box: microphone or Send, the limit, mentions, failures, formats.
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { offlineStore } from "../../../../../shared/communication/offline";
import { RICH_TEXT_FORMAT } from "../../../../../shared/communication/richText";
import { clearAllDrafts, readDraft, writeDraft } from "../../../conversationDrafts";
import { MessageProvider } from "../../../ui/Message";
import type { ComposerInput } from "../logic/useComposer";
import { MessageBox, type MessageBoxEdit, type MessageBoxHandle, type MessageBoxProps } from "./MessageBox";

const env = vi.hoisted(() => ({ record: vi.fn(), clock: 1_000_000 }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-audio", () => ({}));
vi.mock("./useVoiceNote", () => ({
  useVoiceNote: () => ({ active: false, micOff: false, start: env.record, closeMicOff: () => {} }),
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
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      isScreenReaderEnabled: async () => false,
      getRecommendedTimeoutMillis: async (time: number) => time,
    },
  };
});

const owner = { serverOrigin: "https://one.test", companyId: "c", userId: "me" };
const scope = { ...owner, conversationId: "room" };
const onSend = vi.fn<(input: ComposerInput) => Promise<unknown>>();
const box = createRef<MessageBoxHandle>();
let root: Root;
let host: HTMLElement;

const show = (props: Partial<MessageBoxProps> = {}) =>
  act(async () =>
    root.render(
      <MessageProvider>
        <MessageBox
          ref={box}
          scope={scope}
          to="Aditi Rao"
          members={[{ userId: "me", active: true }, { userId: "alex", active: true }]}
          names={{ me: "Me", alex: "Alex Roy" }}
          canMentionAll={false}
          onSend={onSend}
          voice={{ onSent: async () => {} }}
          {...props}
        />
      </MessageProvider>,
    ),
  );
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
function byLabel(label: string) {
  const found = find(label);
  if (!found) throw new Error(`Nothing is called ${label} in ${host.innerHTML}`);
  return found;
}
const press = (label: string) => act(async () => byLabel(label).click());
const write = (body: string) => act(async () => writeDraft(scope, { body }));
const focus = () => act(async () => byLabel("Message Aditi Rao").focus());
const field = () => byLabel("Message Aditi Rao") as HTMLTextAreaElement;

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  // Two presses of a test are never one double tap
  vi.spyOn(Date, "now").mockImplementation(() => (env.clock += 1000));
  onSend.mockResolvedValue({});
  offlineStore.configure(null);
  await offlineStore.attach(owner);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  offlineStore.reset("logout");
  clearAllDrafts();
  vi.restoreAllMocks();
});

it("is a microphone without text and Send with text", async () => {
  await show();
  expect(find("Send")).toBeNull();
  await press("Record a voice note");
  expect(env.record).toHaveBeenCalledOnce();
  await write("The slab is finished");
  expect(find("Record a voice note")).toBeNull();
  await press("Send");
  expect(onSend).toHaveBeenCalledOnce();
  expect(onSend.mock.calls[0][0]).toMatchObject({ body: "The slab is finished", replyToId: "" });
  expect(field().value).toBe("");
  expect(find("Record a voice note")).not.toBeNull();
});

it("has no microphone where voice notes are not possible, and says that the text is missing", async () => {
  await show({ voice: undefined });
  expect(find("Record a voice note")).toBeNull();
  await press("Send");
  expect(onSend).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Write a message first");
});

it("counts from 9,500 characters, and sends nothing above 10,000", async () => {
  await show();
  await write("a".repeat(9499));
  expect(host.textContent).not.toContain("characters");
  // An emoji is one character for the server
  await write("a".repeat(9599) + "👍");
  expect(host.textContent).toContain("400 characters left");
  const long = "a".repeat(10001);
  await write(long);
  expect(host.textContent).toContain("1 character too many");
  await press("Send");
  expect(onSend).not.toHaveBeenCalled();
  expect(host.querySelector("[role=alert]")?.textContent).toContain("This message is too longSplit it into two.");
  expect(field().value).toBe(long);
});

it("offers Everyone first, and only to the owner and the moderators", async () => {
  await show();
  await write("@");
  await focus();
  expect(find("Mention Alex Roy")).not.toBeNull();
  expect(find("Mention everyone. You can do this once in 5 minutes")).toBeNull();
  await show({ canMentionAll: true });
  const rows = [...host.querySelectorAll('[data-testid="message-mentions"] [role=button]')];
  expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
    "Mention everyone. You can do this once in 5 minutes",
    "Mention Alex Roy",
  ]);
  await press("Mention everyone. You can do this once in 5 minutes");
  expect(field().value).toBe("@everyone ");
  await press("Send");
  expect(onSend.mock.calls[0][0]).toMatchObject({ mentionAll: true });
});

it("says the limit of 5 minutes, and the text can be changed at once", async () => {
  onSend.mockRejectedValue(Object.assign(new Error("Too many."), { status: 429, code: "mention_rate" }));
  await show({ canMentionAll: true });
  await write("@everyone the crane is here");
  await press("Send");
  expect(host.textContent).toContain("Everyone can be called once in 5 minutes");
  expect(readDraft(scope)).toMatchObject({ body: "@everyone the crane is here", pendingPayload: null, error: "" });
  expect(find("Try again")).toBeNull();
});

it("tells a failure, and tries again with the same message", async () => {
  onSend.mockRejectedValueOnce(Object.assign(new Error("Cannot reach the server."), { status: 0, code: "network" }));
  await show();
  await write("Try me");
  await press("Send");
  expect(host.textContent).toContain("Message not sent");
  expect(host.textContent).toContain("Check your connection.");
  expect(field().value).toBe("Try me");
  await press("Try again");
  const [first, second] = onSend.mock.calls.map(([input]) => input);
  expect(second.clientMessageId).toBe(first.clientMessageId);
  expect(field().value).toBe("");
  expect(host.textContent).not.toContain("Not sent");
});

it("gives the text of a failed message back to change it", async () => {
  onSend.mockRejectedValueOnce(Object.assign(new Error("Something went wrong."), { status: 500 }));
  await show();
  await write("Wrong word");
  await press("Send");
  expect(find("Send the same message again")).not.toBeNull();
  await press("Change the text");
  expect(readDraft(scope)).toMatchObject({ body: "Wrong word", pendingPayload: null });
  expect(find("Send")).not.toBeNull();
});

it("shows the reason in the place of the box when nobody may write", async () => {
  await show({ readOnly: "You have read-only access." });
  expect(host.textContent).toBe("You have read-only access.");
  expect(host.querySelector("textarea")).toBeNull();
  expect(host.querySelector("[role=button]")).toBeNull();
});

it("shows which message is answered and lets it go", async () => {
  const onClearReply = vi.fn();
  await show({ reply: { id: "m1", name: "Aditi Rao", words: "Is it done?" }, onClearReply });
  expect(find("Answer to Aditi Rao. Is it done?")).not.toBeNull();
  await write("Yes");
  await press("Send");
  expect(onSend.mock.calls[0][0]).toMatchObject({ replyToId: "m1" });
  onClearReply.mockClear();
  await press("Do not answer this message");
  expect(onClearReply).toHaveBeenCalledOnce();
});

it("changes an old message and keeps the draft", async () => {
  const edit: MessageBoxEdit = {
    text: "Old words",
    setText: vi.fn(),
    selection: undefined,
    onSelectionChange: vi.fn(),
    applyFormat: vi.fn(),
    insertEmoji: vi.fn(),
    saveEdit: vi.fn(async () => {}),
    onCancel: vi.fn(),
  };
  await show();
  await write("My draft");
  await show({ edit });
  // The line above the field has the same spoken name
  expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Change your message"]')?.value).toBe("Old words");
  await press("Save the change");
  expect(edit.saveEdit).toHaveBeenCalledOnce();
  await press("Stop changing the message");
  expect(edit.onCancel).toHaveBeenCalledOnce();
  await act(async () => box.current?.insertEmoji("👍"));
  expect(edit.insertEmoji).toHaveBeenCalledWith("👍");
  await show();
  expect(field().value).toBe("My draft");
  expect(onSend).not.toHaveBeenCalled();
});

it("opens all nine formats, Bold first", async () => {
  await show({ format: RICH_TEXT_FORMAT });
  await act(async () => box.current?.showFormats());
  const names = [...host.querySelectorAll("[role=toolbar] [role=button]")].map((one) => one.getAttribute("aria-label"));
  expect(names).toHaveLength(9);
  expect(names[0]).toBe("Bold");
  await write("");
  await press("Bold");
  expect(field().value).toContain("**");
  await press("Close formats");
  expect(host.querySelector("[role=toolbar]")).toBeNull();
});

it("records a voice note from the panel, but never over a written text", async () => {
  await show();
  await act(async () => box.current?.startVoice());
  expect(env.record).toHaveBeenCalledOnce();
  await write("The slab is finished");
  await act(async () => box.current?.startVoice());
  expect(env.record).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("Send your text first");
  expect(field().value).toBe("The slab is finished");
});

it("erases one letter or one whole emoji, and starts a mention", async () => {
  await show();
  await write("Ok 👍🏽");
  await act(async () => box.current?.eraseLetter());
  expect(readDraft(scope).body).toBe("Ok ");
  await write("Ok 👨‍👩‍👧");
  await act(async () => field().focus()); // the caret goes to the end
  await act(async () => box.current?.eraseLetter());
  expect(readDraft(scope).body).toBe("Ok ");
  await act(async () => box.current?.eraseLetter());
  expect(readDraft(scope).body).toBe("Ok");
  await act(async () => box.current?.startMention());
  expect(readDraft(scope).body).toBe("Ok @");
});
