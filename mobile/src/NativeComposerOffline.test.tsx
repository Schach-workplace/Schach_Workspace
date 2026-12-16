// @vitest-environment happy-dom
// Connect 2.0 T024: the native composer queues offline sends and moves an
// unanswered send into the queue under its original client ID.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import NativeComposer from "./NativeComposer";
import { clearAllDrafts, readDraft } from "./conversationDrafts";
import { offlineStore } from "../../shared/communication/offline";

const env = vi.hoisted(() => ({ inputs: new Map<string, (v: string) => void>() }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
vi.mock("expo-router", () => ({ router: { push: vi.fn() } }));
vi.mock("expo-notifications", () => ({}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: any) => createElement("div", {}, children),
}));
// The client's error shape (status 0 is "no answer"), without loading the client.
class NativeApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, accessibilityLabel, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel ?? title }, title),
  PersonAvatar: () => null,
}));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  Platform: { OS: "android" },
  Keyboard: { dismiss: vi.fn() },
  Share: { share: vi.fn(async () => ({})) },
  StyleSheet: { create: (s: any) => s },
  View: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  ScrollView: ({ children }: any) => createElement("div", {}, children),
  Image: () => createElement("img"),
  Pressable: ({ children, onPress, accessibilityLabel, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel }, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) => {
    env.inputs.set(accessibilityLabel, onChangeText);
    return createElement("input", { "aria-label": accessibilityLabel, value, readOnly: true });
  },
}));

const ns = { serverOrigin: "https://fixture.test", companyId: "c", userId: "u" };
const scope = { ...ns, conversationId: "room" };
let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  offlineStore.configure(null);
  await offlineStore.attach(ns);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  offlineStore.reset("logout");
  offlineStore.setOffline(false);
  clearAllDrafts();
  env.inputs.clear();
});

const button = (label: string) =>
  [...container.querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === label || b.textContent === label,
  ) as HTMLButtonElement | undefined;
const field = () => container.querySelector('input[aria-label="Message"]') as HTMLInputElement;
const type = (text: string) => act(async () => env.inputs.get("Message")!(text));
const press = (label: string) =>
  act(async () => {
    button(label)!.click();
  });
const mount = (onSend: (input: any) => Promise<unknown>) =>
  act(async () =>
    root.render(
      <NativeComposer
        durable
        scope={scope}
        reply={null}
        disabled={false}
        members={[]}
        names={{}}
        canMentionAll={false}
        onSend={onSend as any}
        onMedia={() => {}}
      />,
    ),
  );

it("queues a message written offline, clears the composer and lets it be cancelled", async () => {
  const onSend = vi.fn(async () => ({}));
  offlineStore.setOffline(true);
  await mount(onSend);
  // Media is not queued: attaching needs a connection.
  expect(button("Attach media (needs a connection)")!.disabled).toBe(true);
  await type("Written on the ferry");
  await press("Send");
  expect(onSend).not.toHaveBeenCalled();
  expect(field().value).toBe("");
  expect(container.textContent).toContain("Written on the ferry");
  expect(container.textContent).toContain("Waiting for a connection. It is sent automatically.");
  await press("Cancel");
  expect(container.textContent).not.toContain("Written on the ferry");
  expect(offlineStore.items()).toEqual([]);
});

it("moves an unanswered send into the queue under the same client ID", async () => {
  const sends: any[] = [];
  const onSend = vi.fn(async (input: any) => {
    sends.push(input);
    throw new NativeApiError(0, "network", "Cannot reach the server.");
  });
  await mount(onSend);
  await type("Lost signal mid-send");
  await press("Send");
  expect(sends).toHaveLength(1);
  const [item] = offlineStore.items();
  expect(item).toMatchObject({ id: sends[0].clientMessageId, attempts: 1, payload: sends[0] });
  expect(field().value).toBe("");
  expect(readDraft(scope).pendingPayload ?? null).toBeNull();
  // It already left the device once, so it can no longer be cancelled.
  expect(button("Cancel")).toBeUndefined();
  // A later message in the same room waits behind it, even when online.
  await type("Second thought");
  await press("Send");
  expect(sends).toHaveLength(1);
  expect(offlineStore.items().map((q) => q.payload.body)).toEqual(["Lost signal mid-send", "Second thought"]);
});

it("keeps a refused send in the composer instead of queueing it", async () => {
  const onSend = vi.fn(async () => {
    throw new NativeApiError(422, "invalid", "Message is too long.");
  });
  await mount(onSend);
  await type("Rejected text");
  await press("Send");
  expect(offlineStore.items()).toEqual([]);
  expect(container.textContent).toContain("Message is too long.");
  expect(readDraft(scope).body).toBe("Rejected text");
});
