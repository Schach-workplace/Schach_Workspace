// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import Home from "../app/(tabs)/home";

const env = vi.hoisted(() => ({
  push: vi.fn(), company: "c", foreground: true, session: { user: { id: "u" } },
  work: {
    company: { id: "c", timezone: "UTC" }, me: { role: "member", id: "u" },
    expenses: [], tasks: [{ ownerId: "u", status: "todo", id: "t", title: "Read site notes" }],
  },
}));
vi.mock("../KeyboardFrame", () => ({ default: ({ children }: any) => children }));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: ({ children }: any) => children }));
vi.mock("../FeedbackBanner", () => ({ FeedbackLayer: () => null }));
vi.mock("../calls/stage/callOutlet", () => ({ CallOutlet: () => null }));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("../Workspace", () => ({ Page: ({ children }: any) => children, useWorkspace: () => env }));
vi.mock("react-native", () => ({
  View: ({ children }: any) => createElement("div", {}, children),
  ScrollView: ({ children }: any) => createElement("div", {}, children),
  RefreshControl: () => null,
  Text: ({ children }: any) => createElement("span", {}, children),
  Pressable: ({ children, onPress, accessibilityLabel }: any) =>
    createElement("button", { onClick: onPress, "aria-label": accessibilityLabel }, children),
  StyleSheet: { create: (x: unknown) => x },
}));

it("keeps shortcuts scoped, withholds stale content and removes creation for a viewer", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = () => act(async () => root.render(<Home />));
  const button = (label: string) => container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
  try {
    await render();
    expect(container.textContent).toContain("Read site notes");
    button("Open task")!.click();
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/[id]", params: { id: "t", company: "c" } });
    button("New task")!.click();
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/(tabs)/work", params: { create: "1", company: "c" } });
    env.foreground = false;
    await render();
    expect(container.textContent).not.toContain("Read site notes");
    env.foreground = true;
    env.company = "d";
    await render();
    expect(button("Open task")).toBeNull();
    env.company = "c";
    env.session.user.id = "other";
    await render();
    expect(button("New task")).toBeNull();
    env.session.user.id = "u";
    env.work.me.role = "viewer";
    await render();
    expect(button("New task")).toBeNull();
    expect(container.textContent).toContain("Read-only access");
  } finally {
    await act(async () => root.unmount());
  }
});
