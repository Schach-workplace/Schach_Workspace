// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import WorkspaceFrame from "./WorkspaceFrame";
import { Action } from "./ConnectUI";
import { FilterBar } from "./MobileUI";

const dimensions = vi.hoisted(() => ({ width: 420, fontScale: 1 }));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  useWindowDimensions: () => dimensions,
  Image: ({ source }: any) => createElement("img", { src: source?.uri }),
  StyleSheet: { create: <T,>(s: T) => s },
  View: ({
    children,
    style,
    pointerEvents,
    accessibilityElementsHidden,
  }: any) =>
    createElement(
      "div",
      {
        style: Array.isArray(style) ? Object.assign({}, ...style) : style,
        "data-pointer": pointerEvents,
        "aria-hidden": accessibilityElementsHidden || undefined,
      },
      children,
    ),
  Text: ({ children, accessibilityRole }: any) =>
    createElement("span", { role: accessibilityRole }, children),
  Pressable: ({
    children,
    onPress,
    disabled,
    testID,
    accessibilityLabel,
    accessibilityState,
    style,
  }: any) =>
    createElement(
      "button",
      {
        onClick: onPress,
        disabled,
        "data-testid": testID,
        "aria-label": accessibilityLabel,
        "aria-pressed": accessibilityState?.selected,
        "aria-busy": accessibilityState?.busy,
        "aria-expanded": accessibilityState?.expanded,
        style:
          typeof style === "function"
            ? Object.assign({}, ...style({ pressed: false }).filter(Boolean))
            : style,
      },
      children,
    ),
  ScrollView: ({ children, keyboardShouldPersistTaps }: any) =>
    createElement(
      "div",
      { "data-scroll": true, "data-keyboard-taps": keyboardShouldPersistTaps },
      children,
    ),
  Modal: ({ children }: any) => children,
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children, edges }: any) =>
    createElement("main", { "data-edges": edges?.join(",") }, children),
}));
vi.mock("./KeyboardFrame", () => ({
  default: ({ children }: any) => children,
}));

let cleanup = async () => {};
afterEach(async () => {
  await cleanup();
  Object.assign(dimensions, { width: 420, fontScale: 1 });
});
async function render(overrides: Record<string, unknown> = {}) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const c = document.createElement("div");
  const root = createRoot(c);
  const props = {
    children: overrides.children,
    roleName: "Member",
    companies: [
      { id: "a", name: "Fictional North" },
      { id: "b", name: "Fictional South" },
    ],
    company: "a",
    scopeKey: "a:person",
    foreground: true,
    scroll: true,
    onSwitchCompany: vi.fn(),
    onDismissError: vi.fn(),
    error: "",
    ...overrides,
  };
  const update = async (next: Record<string, unknown>) => {
    Object.assign(props, next);
    await act(async () =>
      root.render(
        createElement(
          WorkspaceFrame,
          props as any,
          (props.children as any) ?? createElement("span", {}, "Private child"),
        ),
      ),
    );
  };
  await update({});
  cleanup = async () => act(async () => root.unmount());
  return { c, props, update };
}

it("announces company selection and dispatches the original company id", async () => {
  const { c, props } = await render({ error: "Fictional connection error" });
  const toggle = c.querySelector<HTMLButtonElement>('[data-testid="workspace-company-selector"]')!;
  expect(c.querySelector('[aria-label="Fictional South"]')).toBeNull();
  await act(async () => toggle.click());
  expect(
    c
      .querySelector('[aria-label="Fictional North"]')
      ?.getAttribute("aria-pressed"),
  ).toBe("true");
  await act(async () =>
    (c.querySelector('[aria-label="Fictional South"]') as HTMLElement).click(),
  );
  expect(props.onSwitchCompany).not.toHaveBeenCalled();
  expect(c.textContent).toContain("unsaved forms");
  await act(async () => c.querySelector<HTMLButtonElement>('[aria-label="Switch company"]')!.click());
  expect(props.onSwitchCompany).toHaveBeenCalledWith("b");
  expect(c.querySelector('[role="alert"]')?.textContent).toContain(
    "Fictional connection error",
  );
  await act(async () =>
    (c.querySelector('[aria-label="Dismiss error"]') as HTMLElement).click(),
  );
  expect(props.onDismissError).toHaveBeenCalledOnce();
});

it("uses bottom safe area on request and keeps taps available inside scrolling forms", async () => {
  const { c } = await render({ safeBottom: true });
  expect(c.querySelector("main")?.getAttribute("data-edges")).toContain(
    "bottom",
  );
  expect(c.querySelector('[data-keyboard-taps="handled"]')).not.toBeNull();
});
it("offers a full-size task search action in the compact header", async () => {
  dimensions.width = 320;
  const search = vi.fn();
  const { c, update } = await render({ onOpenTaskSearch: search, onOpenAiChat: vi.fn(), onOpenInbox: vi.fn() });
  const button = c.querySelector<HTMLButtonElement>('[aria-label="Search tasks"]')!;
  expect(button.style.minHeight).toBe("48px");
  await act(async () => button.click());
  expect(search).toHaveBeenCalledOnce();
  await update({ foreground: false });
  expect(c.querySelector('[aria-label="Search tasks"]')).toBeNull();
});

it("keeps the Inbox badge and compact AI Chat accessible in the header", async () => {
  const openInbox = vi.fn();
  const openAiChat = vi.fn();
  const { c, update } = await render({
    unreadNotifications: 104,
    onOpenInbox: openInbox,
    onOpenAiChat: openAiChat,
  });
  const bell = c.querySelector<HTMLButtonElement>('[data-testid="workspace-header-inbox"]')!;
  const aiChat = c.querySelector<HTMLButtonElement>('[data-testid="workspace-ai-chat"]')!;
  expect(aiChat.textContent).toBe("AI Chat");
  expect(bell.textContent).toBe("99+");
  expect(bell.getAttribute("aria-label")).toBe("Inbox, 104 unread notifications");
  for (const button of [bell, aiChat]) {
    expect(button.style.minHeight).toBe("48px");
    expect(button.style.minWidth).toBe("48px");
    button.click();
  }
  expect(openInbox).toHaveBeenCalledOnce();
  expect(openAiChat).toHaveBeenCalledOnce();

  dimensions.width = 320;
  await update({ unreadNotifications: 0 });
  expect(bell.textContent).toBe("");
  expect(bell.getAttribute("aria-label")).toBe("Inbox");
  expect(aiChat.textContent).toBe("");
  expect(aiChat.getAttribute("aria-label")).toBe("AI Chat");
  Object.assign(dimensions, { width: 420, fontScale: 2 });
  await update({});
  expect(aiChat.textContent).toBe("");
  expect(aiChat.getAttribute("aria-label")).toBe("AI Chat");
  await update({ foreground: false });
  expect(c.querySelector('[data-testid="workspace-header-inbox"]')).toBeNull();
});

it.each([true, false])(
  "hides preserved background children from touch and accessibility, scroll=%s",
  async (scroll) => {
    const { c, update } = await render({ preserveMounted: true, scroll });
    await update({ foreground: false });
    const hidden = c.querySelector(
      '[aria-hidden="true"][data-pointer="none"]',
    ) as HTMLElement;
    expect(hidden?.textContent).toContain("Private child");
    expect(hidden?.style.opacity).toBe("0");
    expect(hidden?.getAttribute("data-pointer")).toBe("none");
    await update({ foreground: true });
    expect(
      c.querySelector('[aria-hidden="true"][data-pointer="none"]'),
    ).toBeNull();
  },
);

it("unmounts ordinary background content and resets mounted state on a scope change", async () => {
  function Child() {
    const [n, set] = useState(0);
    return createElement("button", { onClick: () => set(n + 1) }, "Draft " + n);
  }
  const { c, update } = await render({ children: createElement(Child) });
  await act(async () =>
    [...c.querySelectorAll("button")]
      .find((b) => b.textContent === "Draft 0")!
      .click(),
  );
  expect(c.textContent).toContain("Draft 1");
  await update({ scopeKey: "b:person", company: "b" });
  expect(c.textContent).toContain("Draft 0");
  await update({ foreground: false });
  expect(c.textContent).not.toContain("Draft 0");
});

it("retains disabled and selected action semantics with comfortable touch targets", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const c = document.createElement("div");
  const root = createRoot(c);
  const press = vi.fn();
  cleanup = async () => act(async () => root.unmount());
  await act(async () =>
    root.render(
      createElement(Action, {
        title: "Pending",
        onPress: press,
        disabled: true,
        selected: true,
      }),
    ),
  );
  const button = c.querySelector("button")!;
  button.click();
  expect(press).not.toHaveBeenCalled();
  expect(button.getAttribute("aria-pressed")).toBe("true");
  expect(parseInt(button.style.minHeight)).toBeGreaterThanOrEqual(48);
  expect(parseInt(button.style.minWidth)).toBeGreaterThanOrEqual(48);
});

it("announces busy and expanded actions and prevents changes to disabled filters", async () => {
  const press = vi.fn();
  const filter = vi.fn();
  const { c } = await render({
    children: [
      createElement(Action, {
        key: "action",
        title: "Review filters",
        expanded: true,
        busy: true,
        onPress: press,
      }),
      createElement(FilterBar, {
        key: "filters",
        label: "Status",
        value: "open",
        disabled: true,
        options: [
          { value: "open", label: "Open" },
          { value: "closed", label: "Closed" },
        ],
        onChange: filter,
      }),
    ],
  });
  const action = c.querySelector<HTMLButtonElement>(
    '[aria-label="Review filters"]',
  )!;
  expect(action.getAttribute("aria-expanded")).toBe("true");
  expect(action.getAttribute("aria-busy")).toBe("true");
  action.click();
  const option = c.querySelector<HTMLButtonElement>('[aria-label="Open"]')!;
  expect(option.getAttribute("aria-pressed")).toBe("true");
  expect(option.disabled).toBe(true);
  option.click();
  expect(press).not.toHaveBeenCalled();
  expect(filter).not.toHaveBeenCalled();
});

it("cancels a pending company switch when the active call is backgrounded", async () => {
  const { c, props, update } = await render({ activeCall: true });
  await act(async () => c.querySelector<HTMLButtonElement>('[data-testid="workspace-company-selector"]')!.click());
  await act(async () => c.querySelector<HTMLButtonElement>('[aria-label="Fictional South"]')!.click());
  expect(c.textContent).toContain("ends your current call");
  await update({ foreground: false });
  await update({ foreground: true });
  expect(c.querySelector('[aria-label="Switch company"]')).toBeNull();
  expect(props.onSwitchCompany).not.toHaveBeenCalled();
});

it("offers recovery after an initial read fails without revealing private company content", async () => {
  const onRetry = vi.fn(async () => {});
  const { c, update } = await render({ foreground: false, appActive: true, error: "Offline", onRetry });
  expect(c.textContent).not.toContain("Private child");
  await act(async () => c.querySelector<HTMLButtonElement>('[aria-label="Retry company access"]')!.click());
  expect(onRetry).toHaveBeenCalledOnce();
  await act(async () => c.querySelector<HTMLButtonElement>('[data-testid="workspace-company-selector"]')!.click());
  expect(c.querySelector('[aria-label="Fictional South"]')).not.toBeNull();
  await update({ appActive: false });
  expect(c.querySelector('[aria-label="Fictional South"]')).toBeNull();
  expect(c.querySelector('[aria-label="Retry company access"]')).toBeNull();
});
