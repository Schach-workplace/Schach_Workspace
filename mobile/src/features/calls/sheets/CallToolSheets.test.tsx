// @vitest-environment happy-dom
// C-CALL-12: everything that More opens in a running call. One notice of a recording, never two, and a question that was
// only closed stays in More.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CallToolSheets, type CallToolSheetsProps } from "./CallToolSheets";
import type { CallTools } from "./useCallTools";

vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, title, onClose, actions, children }: {
    open: boolean;
    title: string;
    onClose: () => void;
    actions?: ReactNode;
    children?: ReactNode;
  }) =>
    open
      ? createElement("section", { role: "dialog", title }, children, actions, createElement("button", { "aria-label": "Close", onClick: onClose }))
      : null,
}));
vi.mock("./useAudioRoutes", () => ({}));
vi.mock("./useCallRecording", () => ({}));
vi.mock("../engine/callRoomContext", () => ({
  useCallRoom: () => ({ sound: { loading: false, choices: [], choose: async () => true } }),
}));
vi.mock("./CaptionSheets", () => ({
  CaptionSheets: ({ open }: { open: boolean }) => (open ? "The captions." : null),
  captionsOffered: ({ offered }: { offered: boolean }) => offered,
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
const answer = vi.fn(async () => {});
const noticeRead = vi.fn();
const onLeave = vi.fn();
const onClose = vi.fn();
const view = { id: "rec", state: "consent_pending", expiresAt: null };
const show = (recording: object, more: Partial<CallToolSheetsProps> = {}, offered = false) => {
  const tools = {
    recording: { busy: false, notice: null, question: null, noticeRead, answer, ...recording },
    captions: { offered, session: null },
  } as unknown as CallTools;
  return act(async () => root.render(<CallToolSheets open="" onClose={onClose} tools={tools} onLeave={onLeave} {...more} />));
};
const titles = () => [...host.querySelectorAll('[role="dialog"]')].map((sheet) => sheet.getAttribute("title"));
const press = (label: string) =>
  act(async () => {
    const found = [...host.querySelectorAll<HTMLElement>("[aria-label]")].find((one) => one.getAttribute("aria-label")!.startsWith(label));
    if (!found) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    found.click();
  });

beforeEach(() => {
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("tells a recording with one sheet: OK stays, Leave goes", async () => {
  await show({ notice: { ...view, state: "recording" } });
  expect(titles()).toEqual(["This call is being recorded"]);
  await press("OK");
  expect(noticeRead).toHaveBeenCalledOnce();
  await press("Leave call");
  expect(onLeave).toHaveBeenCalledOnce();
});

it("asks for consent in the call and sends the answer", async () => {
  await show({ question: view });
  expect(titles()).toEqual(["Someone wants to record this call"]);
  await press("Decline");
  expect(answer).toHaveBeenLastCalledWith("declined");
  await press("Consent to recording");
  expect(answer).toHaveBeenLastCalledWith("granted");
});

it("keeps a question that was only closed in More", async () => {
  await show({ question: view });
  await press("Close");
  expect(answer).not.toHaveBeenCalled();
  expect(titles()).toEqual([]);
  await show({ question: view }, { open: "more" });
  expect(titles()).toHaveLength(1);
  await press("Answer about the recording");
  expect(onClose).toHaveBeenCalledOnce();
  await show({ question: view });
  expect(titles()).toEqual(["Someone wants to record this call"]);
});

it("offers captions only where they work", async () => {
  await show({}, { open: "more", onChat: vi.fn() });
  expect(host.querySelector('[aria-label^="Captions"]')).toBeNull();
  await show({}, { open: "more", onChat: vi.fn() }, true);
  await press("Captions");
  expect(host.textContent).toContain("The captions.");
});
