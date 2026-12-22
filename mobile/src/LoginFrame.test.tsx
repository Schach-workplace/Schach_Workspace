// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import LoginFrame, { LoginHeading } from "./LoginFrame";
vi.mock("react-native", () => ({
  StyleSheet: { create: <T,>(s: T) => s },
  View: ({ children, style, testID }: any) =>
    createElement("div", { style, "data-testid": testID }, children),
  Text: ({ children, style }: any) => createElement("span", { style }, children),
  Image: ({ testID }: any) => createElement("img", { "data-testid": testID }),
  ScrollView: ({
    children,
    keyboardShouldPersistTaps,
    contentContainerStyle,
  }: any) =>
    createElement(
      "div",
      {
        "data-keyboard-taps": keyboardShouldPersistTaps,
        "data-grow": contentContainerStyle.flexGrow,
      },
      children,
    ),
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: any) => createElement("main", {}, children),
}));
vi.mock("./KeyboardFrame", () => ({
  default: ({ children, enabled = true }: any) =>
    createElement("section", { "data-keyboard-aware": enabled }, children),
}));
it("keeps all sign-in fields and the submit action in one safe-area keyboard-aware scroll", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const c = document.createElement("div");
  const root = createRoot(c);
  try {
    await act(async () =>
      root.render(
        <LoginFrame>
          <LoginHeading title="Sign in" description="Use your company email." />
          <button>Sign in</button>
        </LoginFrame>,
      ),
    );
    expect(
      c.querySelector(
        'main [data-keyboard-aware="true"] [data-keyboard-taps="handled"] button',
      )?.textContent,
    ).toBe("Sign in");
    expect(c.querySelector('[data-grow="1"]')).not.toBeNull();
    expect(c.textContent).toContain("Workspace");
    const wordmark = c.querySelector<HTMLElement>(
      '[data-testid="workspace-wordmark"]',
    );
    expect(wordmark?.style.justifyContent).toBe("center");
    expect(wordmark?.style.alignItems).toBe("center");
    expect(wordmark?.querySelector('img[data-testid="workspace-logo"]')).not.toBeNull();
    expect(wordmark?.textContent).toBe("Schach Workspace");
    const heading = [...c.querySelectorAll("span")].find(
      (node) => node.textContent === "Sign in",
    );
    const description = [...c.querySelectorAll("span")].find(
      (node) => node.textContent === "Use your company email.",
    );
    expect(heading?.style.textAlign).toBe("left");
    expect(description?.style.textAlign).toBe("left");
  } finally {
    await act(async () => root.unmount());
  }
});
