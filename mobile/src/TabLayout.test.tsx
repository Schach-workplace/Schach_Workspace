// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import Layout from "./app/(tabs)/_layout";

const workspace = vi.hoisted(() => ({
  company: "fixture",
  foreground: true,
  work: { company: { id: "fixture" }, notificationUnread: 8 },
  policyEpoch: 1,
  fontScale: 1,
  session: { user: { id: "member" }, companies: [{ id: "fixture" }] },
}));

vi.mock("./Workspace", () => ({ useWorkspace: () => workspace }));
vi.mock("./Invitations", () => ({ NoCompanyScreen: () => null }));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: () => null, useSafeAreaInsets: () => ({ bottom: 24 }) }));
vi.mock("react-native", () => ({
  StyleSheet: { create: <T,>(styles: T) => styles },
  ActivityIndicator: () => null,
  useWindowDimensions: () => ({ fontScale: workspace.fontScale }),
  Text: ({ children }: { children: ReactNode }) =>
    createElement("span", {}, children),
  View: ({ children, style, accessibilityElementsHidden }: any) =>
    createElement(
      "div",
      {
        style: Object.assign({}, ...style.filter(Boolean)),
        "aria-hidden": accessibilityElementsHidden,
      },
      children,
    ),
  Image: ({ source, accessible, style }: any) =>
    createElement("img", {
      src: source,
      alt: accessible ? "icon" : "",
      style: Object.assign({}, ...style.filter(Boolean)),
    }),
}));
vi.mock("expo-router", () => {
  const Tabs = Object.assign(
    ({ children, screenOptions }: any) =>
      createElement(
        "nav",
        { "data-min-touch": screenOptions.tabBarItemStyle.minHeight, "data-height": screenOptions.tabBarStyle.height },
        children,
      ),
    {
      Screen: ({ name, options }: any) =>
        options.tabBarButton ? options.tabBarButton() : createElement(
          "button",
          {
            "data-testid": options.tabBarButtonTestID,
            "aria-label": options.tabBarAccessibilityLabel ?? options.title,
          },
          options.tabBarIcon({
            color: "#000",
            focused: name === "work",
            size: 22,
          }),
          options.title,
        ),
    },
  );
  return { Tabs, Redirect: () => null };
});

it("keeps Connect in the five-tab navigation with distinct icons and scalable labels", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Layout />));
    expect(container.querySelector("nav")?.dataset.minTouch).toBe("48");
    expect(container.querySelector("nav")?.dataset.height).toBe("84");
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.map((button) => button.dataset.testid)).toEqual([
      "workspace-tab-home",
      "workspace-tab-work",
      "workspace-tab-connect",
      "workspace-tab-inbox",
      "workspace-tab-more",
    ]);
    expect(buttons.map((button) => button.childNodes[1]?.textContent)).toEqual([
      "Home", "Tasks", "Chat", "Inbox", "More",
    ]);
    const images = [...container.querySelectorAll("img")];
    expect(new Set(images.map((image) => image.src)).size).toBe(5);
    for (const image of images) {
      expect(image.alt).toBe("");
      expect(image.style.width).toBe("22px");
      expect(image.style.height).toBe("22px");
      expect(image.parentElement?.style.alignItems).toBe("center");
      expect(image.parentElement?.style.justifyContent).toBe("center");
    }
    expect(images[1]?.parentElement?.style.backgroundColor).not.toBe("");
    expect(buttons[3]?.getAttribute("aria-label")).toContain("8");
    workspace.fontScale = 2;
    await act(async () => root.render(<Layout />));
    expect(container.querySelector("nav")?.dataset.height).toBe("94");
  } finally {
    workspace.fontScale = 1;
    await act(async () => root.unmount());
  }
});
