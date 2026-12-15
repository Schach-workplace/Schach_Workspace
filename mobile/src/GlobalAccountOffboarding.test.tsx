// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import GlobalAccountOffboarding from "./GlobalAccountOffboarding";

const access = vi.hoisted(() => ({
  actor: { id: "operator", isPlatformAdmin: false },
  offboard: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    foreground: true, work: { people: [{ id: "target" }] },
    session: { user: access.actor }, refresh: access.refresh,
  }),
}));
vi.mock("./client", () => ({ client: { generation: 1, request: access.offboard } }));
vi.mock("./execution", () => ({ useExecutionGuard: () => () => () => true }));
vi.mock("./MobileUI", () => ({
  StatusNotice: ({ children }: { children: React.ReactNode }) => createElement("p", {}, children),
  SectionHeading: ({ title }: { title: string }) => createElement("h2", {}, title),
  Surface: ({ children }: { children: React.ReactNode }) => createElement("section", {}, children),
}));
vi.mock("./ConnectUI", () => ({
  Action: ({ title, onPress, disabled, busy }: {
    title: string; onPress: () => void; disabled?: boolean; busy?: boolean;
  }) => createElement("button", { onClick: onPress, disabled: disabled || busy }, title),
}));
vi.mock("./PeopleControls", () => ({
  PeopleField: ({ label, value, onChange }: {
    label: string; value: string; onChange: (value: string) => void;
  }) => createElement("input", {
    value, "aria-label": label, onInput: (event: React.FormEvent<HTMLInputElement>) =>
      onChange(event.currentTarget.value),
  }),
}));

it("requires a platform operator and an exact confirmation for the selected account", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  const root = createRoot(node);
  const render = (userId: string) => act(async () => root.render(<GlobalAccountOffboarding userId={userId} />));
  try {
    await render("target");
    expect(node.querySelector("button")).toBeNull();
    access.actor = { id: "target", isPlatformAdmin: true };
    await render("target");
    expect(node.querySelector("button")).toBeNull();
    access.actor = { id: "operator", isPlatformAdmin: true };
    await render("target");
    const button = node.querySelector("button")!;
    const input = node.querySelector("input")!;
    expect(button.disabled).toBe(true);
    const enter = (value: string) => act(async () => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await enter("offboard");
    expect(button.disabled).toBe(true);
    await enter("OFFBOARD");
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
    expect(access.offboard).toHaveBeenCalledExactlyOnceWith("/admin/users/target/offboard", "POST", {});
    expect(access.refresh).toHaveBeenCalledOnce();
    expect(node.textContent).toContain("Account suspended and access revoked in every company.");
  } finally {
    await act(async () => root.unmount());
  }
});
