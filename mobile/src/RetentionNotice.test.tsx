// @vitest-environment happy-dom
// T051 on phones: the effective retention of a conversation, with permission-gated editing.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { RetentionNotice } from "./RetentionNotice";
import { client } from "./client";
import { roomRetention } from "../../shared/communication/policy.cases";

vi.mock("./GluestackUI", () => ({
  TextInput: ({ value, accessibilityLabel, onChangeText }: any) =>
    <input aria-label={accessibilityLabel} value={value} onInput={e => onChangeText(e.currentTarget.value)} />,
  Box: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
}));
vi.mock("./ConnectUI", () => ({ ui: {}, Action: ({ title, onPress }: any) => <button onClick={onPress}>{title}</button> }));
vi.mock("./ConnectPresentation", () => ({ connectStyle: {} }));
vi.mock("./confirmAction", () => ({ confirmAction: vi.fn() }));
vi.mock("./client", () => ({ client: { request: vi.fn() } }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.mocked(client.request).mockReset();
});
async function render(conversationId = "r1") {
  const host = document.createElement("div");
  root = createRoot(host);
  await act(async () =>
    root!.render(<RetentionNotice company="c1" conversationId={conversationId} />),
  );
  return host;
}

it("shows members what applies and offers no control", async () => {
  vi.mocked(client.request).mockResolvedValue(roomRetention({ canEdit: false }));
  const host = await render();
  expect(client.request).toHaveBeenCalledWith("/companies/c1/conversations/r1/retention");
  expect(host.textContent).toContain("Messages here are deleted after 30 days");
  expect(host.textContent).not.toContain("on the web");
  expect(host.querySelectorAll("button,input")).toHaveLength(0);
});

it("tells an administrator where to change it", async () => {
  vi.mocked(client.request).mockResolvedValue(roomRetention());
  const host = await render();
  expect(host.textContent).toContain("Edit retention");
  expect(host.textContent).not.toContain("on the web");
});

it("shows nothing on an older server", async () => {
  vi.mocked(client.request).mockRejectedValue(new Error("not found"));
  expect((await render()).textContent).toBe("");
});

it("previews only the changed field and never commits a cancelled effect", async () => {
  const { confirmAction } = await import("./confirmAction");
  const initial = roomRetention();
  const path = "/companies/c1/conversations/r1/retention";
  vi.mocked(client.request).mockImplementation(async (p, method) =>
    p.endsWith("/preview") ? { impact: [{ label: "Messages", count: 2 }], total: 2, confirmation: "reviewed", requiresConfirmation: true }
      : method === "PATCH" ? { ...initial, version: initial.version + 1 } : initial as any);
  const host = await render();
  const click = async (title: string) => act(async () =>
    [...host.querySelectorAll("button")].find(b => b.textContent === title)!.click());
  await click("Edit retention");
  const field = host.querySelector<HTMLInputElement>('[aria-label="Messages (days)"]')!;
  await act(async () => {
    field.value = "7";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  vi.mocked(confirmAction).mockResolvedValueOnce(false);
  await click("Review changes");
  expect(client.request).toHaveBeenCalledWith(path + "/preview", "POST", { messageRetentionDays: 7 });
  expect(vi.mocked(client.request).mock.calls.some(args => args[1] === "PATCH")).toBe(false);
  vi.mocked(confirmAction).mockResolvedValueOnce(true);
  await click("Review changes");
  expect(client.request).toHaveBeenCalledWith(path, "PATCH", {
    messageRetentionDays: 7, expectedVersion: initial.version, confirmation: "reviewed",
  });
});
