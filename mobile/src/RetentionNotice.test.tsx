// @vitest-environment happy-dom
// T051 on phones: the effective retention of a conversation, read-only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { RetentionNotice } from "./RetentionNotice";
import { client } from "./client";
import { roomRetention } from "../../shared/communication/policy.cases";

vi.mock("./GluestackUI", () => ({
  Box: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
}));
vi.mock("./ConnectUI", () => ({ ui: {} }));
vi.mock("./ConnectPresentation", () => ({ connectStyle: {} }));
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
  expect(host.textContent).toContain("on the web");
  expect(host.querySelectorAll("button,input")).toHaveLength(0);
});

it("shows nothing on an older server", async () => {
  vi.mocked(client.request).mockRejectedValue(new Error("not found"));
  expect((await render()).textContent).toBe("");
});
