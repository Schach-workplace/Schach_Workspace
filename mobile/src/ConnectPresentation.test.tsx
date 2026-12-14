// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ChatCallControls, ConversationTools } from "./ConnectPresentation";
const platform = vi.hoisted(() => ({ OS: "android" }));
vi.mock("react-native", () => ({
  Platform: platform,
  View: ({ children }: any) => createElement("div", {}, children),
  ScrollView: ({ children }: any) => createElement("div", {}, children),
  Modal: ({ children, visible, onDismiss }: any) =>
    visible ? createElement("section", { "aria-label": "Conversation menu" }, children)
      : platform.OS === "ios" ? createElement("button", { onClick: onDismiss }, "Native dismissal completed") : null,
  useWindowDimensions: () => ({ width: 320, height: 720 }),
  Image: () => null,
  Text: ({ children }: any) => createElement("span", {}, children),
  Pressable: ({ children, onPress, accessibilityLabel, accessibilityState, disabled }: any) =>
    createElement(
      "button",
      { onClick: onPress, "aria-expanded": accessibilityState?.expanded, "aria-label": accessibilityLabel, disabled },
      children,
    ),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
it("provides separately labeled audio and video call shortcuts", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const onCall = vi.fn();
  try {
    await act(async () => root.render(<ChatCallControls disabled={false} onCall={onCall} />));
    for (const label of ["Audio call", "Video call"]) {
      const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
      expect(button).not.toBeNull();
      await act(async () => button!.click());
    }
    expect(onCall.mock.calls).toEqual([["audio"], ["video"]]);
    await act(async () => root.render(<ChatCallControls disabled onCall={onCall} />));
    expect(host.querySelectorAll("button:disabled")).toHaveLength(2);
  } finally {
    await act(async () => root.unmount());
  }
});
vi.mock("./ConnectUI", () => ({
  Action: ({ title, onPress, disabled, expanded }: any) =>
    createElement(
      "button",
      { onClick: onPress, disabled, "aria-expanded": expanded },
      title,
    ),
}));
it("discloses secondary tools, preserves their handlers and disabled calls", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const search = vi.fn(),
    records = vi.fn(),
    mentions = vi.fn(),
    call = vi.fn();
  await act(async () =>
    root.render(
      <ConversationTools
        disabled
        actions={[{ title: "Details", open: vi.fn() }, { title: "AI Chat", open: vi.fn() }, { title: "Local assistance", open: vi.fn() }]}
        onSearch={search}
        onRecords={records}
        onMentions={mentions}
        onCall={call}
      />,
    ),
  );
  expect(host.textContent).not.toContain("Search & pins");
  const toggle = host.querySelector("button")!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(host.querySelector('section[aria-label="Conversation menu"]')).not.toBeNull();
  expect(host.querySelector("section")?.textContent).toContain("DetailsAI ChatLocal assistance");
  for (const [label, callback] of [
    ["Search & pins", search],
    ["Conversation records", records],
    ["Mentions in loaded history", mentions],
  ] as const) {
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === label)!
        .click(),
    );
    expect(callback).toHaveBeenCalledTimes(1);
    expect(host.querySelector("section")).toBeNull();
    await act(async () => toggle.click());
  }
  const calls = [...host.querySelectorAll("button")].find(
    (b) => b.textContent === "Calls in progress",
  )!;
  expect(calls.disabled).toBe(true);
  await act(async () => calls.click());
  expect(call).not.toHaveBeenCalled();
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Close conversation menu"]')!.click());
  expect(host.textContent).not.toContain("Search & pins");
  await act(async () => root.unmount());
});
it("waits for the iOS sheet to dismiss before opening its destination", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  const root = createRoot(node);
  const onSearch = vi.fn();
  platform.OS = "ios";
  const press = (label: string) => act(async () => {
    [...node.querySelectorAll("button")].find((button) => button.textContent === label || button.getAttribute("aria-label") === label)!.click();
  });
  try {
    await act(async () => root.render(
      <ConversationTools disabled={false} onSearch={onSearch} onRecords={vi.fn()} onMentions={vi.fn()} onCall={vi.fn()} />,
    ));
    await press("Conversation menu");
    await press("Search & pins");
    expect(onSearch).not.toHaveBeenCalled();
    await press("Native dismissal completed");
    expect(onSearch).toHaveBeenCalledOnce();
  } finally {
    platform.OS = "android";
    await act(async () => root.unmount());
  }
});
it("keeps enabled calling explicit and resets tool expansion on a conversation-scope remount", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div"),
    root = createRoot(node),
    call = vi.fn();
  const props = {
    disabled: false,
    onSearch: vi.fn(),
    onRecords: vi.fn(),
    onMentions: vi.fn(),
    onCall: call,
  };
  try {
    await act(async () =>
      root.render(<ConversationTools key="company:a:chat:one" {...props} />),
    );
    await act(async () => node.querySelector("button")!.click());
    await act(async () =>
      [...node.querySelectorAll("button")]
        .find((b) => b.textContent === "Calls in progress")!
        .click(),
    );
    expect(call).toHaveBeenCalledTimes(1);
    await act(async () =>
      root.render(<ConversationTools key="company:b:chat:two" {...props} />),
    );
    expect(node.textContent).not.toContain("Calls in progress");
    expect(node.querySelector("button")!.getAttribute("aria-expanded")).toBe(
      "false",
    );
  } finally {
    await act(async () => root.unmount());
  }
});
