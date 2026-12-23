// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import NativeComposer from "./NativeComposer";
import { clearAllDrafts } from "./conversationDrafts";
import { messageEdit } from "../../shared/communication/messageEdit";
import { RICH_TEXT_FORMAT } from "../../shared/communication/richText";

vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("./features/shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: any) => createElement("div", {}, children),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, accessibilityLabel, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel ?? title }, title),
  PersonAvatar: () => null,
}));

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = null;
  clearAllDrafts();
});

const scope = { serverOrigin: "https://chat.example", companyId: "c", userId: "u", conversationId: "a" };

async function mount(format?: string) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const sends: any[] = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <NativeComposer
        scope={scope}
        disabled={false}
        reply={null}
        members={[]}
        names={{}}
        canMentionAll={false}
        format={format}
        onSend={async (input) => {
          sends.push(input);
        }}
      />,
    ),
  );
  return sends;
}

const byLabel = (label: string) => host!.querySelector<HTMLElement>(`[aria-label="${label}"]`);

async function type(value: string, selection?: [number, number]) {
  const field = byLabel("Message") as HTMLTextAreaElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!;
    setter.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  if (selection) {
    await act(async () => {
      field.focus();
      field.setSelectionRange(selection[0], selection[1]);
      document.dispatchEvent(new Event("selectionchange"));
    });
  }
  return field;
}

async function press(label: string) {
  const el = byLabel(label);
  expect([label, !!el]).toEqual([label, true]);
  await act(async () => el!.click());
}

it("formats the selection from the toolbar and sends the negotiated format", async () => {
  const sends = await mount(RICH_TEXT_FORMAT);
  expect(byLabel("Formatting")).toBeTruthy();
  await type("hello world", [0, 5]);
  await press("Bold");
  expect((byLabel("Message") as HTMLTextAreaElement).value).toBe("**hello** world");
  await press("Send");
  expect(sends).toHaveLength(1);
  expect(sends[0]).toMatchObject({ body: "**hello** world", format: RICH_TEXT_FORMAT });
});

it("sends the legacy payload and offers only emoji against an older server", async () => {
  const sends = await mount();
  expect(byLabel("Bold")).toBeNull();
  expect(byLabel("Insert emoji")).toBeTruthy();
  await type("plain *text*");
  await press("Send");
  expect(sends[0].body).toBe("plain *text*");
  expect(sends[0]).not.toHaveProperty("format");
});

it("inserts an emoji from the labeled sheet and strips hidden controls before sending", async () => {
  const sends = await mount(RICH_TEXT_FORMAT);
  await type("ok \u202Eexe", [3, 3]);
  await press("Insert emoji");
  expect(byLabel("Search emoji")).toBeTruthy();
  await press("Insert Thumbs up \u{1F44D}");
  expect(byLabel("Search emoji")).toBeNull();
  expect((byLabel("Message") as HTMLTextAreaElement).value).toBe("ok \u{1F44D}\u202Eexe");
  await press("Send");
  expect(sends[0].body).toBe("ok \u{1F44D}exe");
});

it("refuses an over-long rich message with the server's reason before sending", async () => {
  const sends = await mount(RICH_TEXT_FORMAT);
  await type("a\n".repeat(1001));
  await press("Send");
  expect(sends).toHaveLength(0);
  expect(host!.textContent).toContain("Messages can have at most 1,000 lines.");
});

it("builds the same edit payloads as the web app", () => {
  const message = { body: "Hi @Mira and @Ola", revision: 2, mentionIds: ["m", "o"] };
  expect(messageEdit(message, "Hi", undefined, {})).toEqual({ expectedRevision: 2, body: "Hi" });
  expect(messageEdit(message, "Hi @Ola", RICH_TEXT_FORMAT, { m: "Mira", o: "Ola" })).toEqual({
    expectedRevision: 2,
    body: "Hi @Ola",
    format: RICH_TEXT_FORMAT,
    mentionIds: ["o"],
  });
});
