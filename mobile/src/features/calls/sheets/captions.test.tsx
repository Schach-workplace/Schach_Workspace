// @vitest-environment happy-dom
// C-CALL-12, second half: captions. Nobody is captioned without an own consent, and both answers look the same.
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  captionDisplay,
  type CaptionLine,
  type CaptionSessionView,
  type CaptionStatus,
} from "../../../../../shared/communication/callCaptions";
import { CaptionBand } from "./CaptionBand";
import { CaptionSheets, captionsOffered } from "./CaptionSheets";
import type { CallCaptions } from "./useCallCaptions";

vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("../../../callCaptionsClient", () => ({ loadCaptionDisplay: async () => {}, nativeCaptionApi: () => ({}) }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({ session: { user: { id: "me" } } }) }));
vi.mock("../../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../../../ui/Sheet", () => ({
  Sheet: (props: { open: boolean; title: string; error?: string; onClose: () => void; children: ReactNode; actions?: ReactNode }) =>
    props.open
      ? createElement(
          "section", { role: "dialog" }, createElement("h2", {}, props.title), props.children, props.error, props.actions,
          createElement("button", { "aria-label": "Close", onClick: props.onClose }),
        )
      : null,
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

const session = (more: Partial<CaptionSessionView> = {}): CaptionSessionView => ({
  id: "s", callId: "call", conversationId: "r", occurrenceId: "", state: "active", reason: "", requestedBy: "a", language: "",
  startedAt: "", version: 1, myConsent: "pending", consentGranted: 1, gaps: 0, retentionDays: 30, canStop: false, ...more,
});
const captions = (one: CaptionSessionView | null, status: Partial<CaptionStatus> = {}): CallCaptions => ({
  session: one, busy: false, error: "",
  status: { session: one, available: true, canStart: false, live: true, languages: ["hi", "en"], captions: [], ...status },
  start: vi.fn(async () => true), stop: vi.fn(async () => true), decide: vi.fn(async () => true),
});
const line = (id: string, text: string): CaptionLine => ({
  id, sequence: 1, revision: 1, speakerId: "a", speakerName: "Aditi Rao", language: "en", startMs: 0, endMs: 1, text,
});

let root: Root;
let host: HTMLElement;
const onClose = vi.fn();
const render = (node: ReactElement) => act(async () => root.render(node));
const button = (start: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].find((one) => one.getAttribute("aria-label")!.startsWith(start));
const press = (start: string) =>
  act(async () => {
    if (!button(start)) throw new Error(`Nothing says "${start}" in ${host.textContent}`);
    button(start)!.click();
  });

beforeEach(() => {
  vi.clearAllMocks();
  captionDisplay.reset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("is not offered without the right", async () => {
  expect(captionsOffered(captions(null))).toBe(false);
  expect(captionsOffered(captions(null, { canStart: true }))).toBe(true);
  expect(captionsOffered(captions(null, { canStart: true, available: false }))).toBe(false);
  await render(<CaptionSheets captions={captions(null)} open onClose={onClose} />);
  expect(host.innerHTML).toBe("");
});

it("asks for the own consent, and both answers look the same", async () => {
  const one = captions(session());
  await render(<CaptionSheets captions={one} open={false} onClose={onClose} />);
  expect(host.textContent).toContain("Caption what you say?");
  expect(host.textContent).toContain("It is deleted after 30 days.");
  expect(button("Agree")!.className).toBe(button("Do not caption me")!.className);
  await press("Do not caption me");
  expect(one.decide).toHaveBeenCalledExactlyOnceWith("declined");
});

it("takes a closed question as no answer", async () => {
  const one = captions(session());
  await render(<CaptionSheets captions={one} open={false} onClose={onClose} />);
  await press("Close");
  expect(host.innerHTML).toBe("");
  expect(one.decide).not.toHaveBeenCalled();
  await render(<CaptionSheets captions={one} open onClose={onClose} />);
  expect(host.textContent).toContain("Your speech is not captioned until you agree.");
  await press("Caption me");
  expect(one.decide).toHaveBeenCalledExactlyOnceWith("granted");
});

it("turns captions on with a language", async () => {
  const one = captions(null, { canStart: true });
  await render(<CaptionSheets captions={one} open onClose={onClose} />);
  expect(host.textContent).toContain("You agree for yourself. Everyone else is asked.");
  await press("Spoken language");
  await press("Hindi");
  await press("Agree and turn on");
  expect(one.start).toHaveBeenCalledExactlyOnceWith("hi");
  expect(onClose).toHaveBeenCalledOnce();
});

it("lets me stop being captioned, and only the host turns captions off for all", async () => {
  const mine = captions(session({ myConsent: "granted" }));
  await render(<CaptionSheets captions={mine} open onClose={onClose} />);
  expect(button("Turn off captions for all")).toBeUndefined();
  await press("Stop captioning me");
  expect(mine.decide).toHaveBeenCalledExactlyOnceWith("declined");
  const host_ = captions(session({ myConsent: "granted", canStop: true }));
  await render(<CaptionSheets captions={host_} open onClose={onClose} />);
  await press("Turn off captions for all");
  expect(host_.stop).toHaveBeenCalledOnce();
});

it("tells everybody once that all words are written down, and offers no way out of it", async () => {
  const one = captions(session({ myConsent: "granted", everyone: true }));
  await render(<CaptionSheets captions={one} open={false} onClose={onClose} />);
  expect(host.textContent).toContain("Captions are on");
  expect(host.textContent).toContain("What everyone in the call says is written down");
  expect(host.textContent).toContain("It is deleted after 30 days.");
  await press("OK");
  expect(host.innerHTML).toBe("");
  await render(<CaptionSheets captions={one} open onClose={onClose} />);
  expect(host.textContent).toContain("Captions are on. What everyone says is written down.");
  expect(button("Stop captioning me")).toBeUndefined();
  expect(button("Caption me")).toBeUndefined();
  expect(button("Turn off captions for all")).toBeUndefined();
  expect(one.decide).not.toHaveBeenCalled();
});

it("does not tell the person who turned captions on, and waits for another notice", async () => {
  const mine = captions(session({ myConsent: "granted", everyone: true, requestedBy: "me", canStop: true }));
  await render(<CaptionSheets captions={mine} open={false} onClose={onClose} />);
  expect(host.innerHTML).toBe("");
  await render(<CaptionSheets captions={mine} open onClose={onClose} />);
  expect(button("Turn off captions for all")).toBeDefined();
  const other = captions(session({ id: "s2", everyone: true, myConsent: "granted" }));
  await render(<CaptionSheets captions={other} open={false} onClose={onClose} wait />);
  expect(host.innerHTML).toBe("");
});

it("says before the start that it is for everyone", async () => {
  const one = captions(null, { canStart: true, everyone: true });
  await render(<CaptionSheets captions={one} open onClose={onClose} />);
  expect(host.textContent).toContain("Everyone in the call is told. Only the host can turn captions off.");
  await press("Turn on");
  expect(one.start).toHaveBeenCalledExactlyOnceWith("");
});

it("keeps how captions look", async () => {
  await render(<CaptionSheets captions={captions(session({ myConsent: "granted" }))} open onClose={onClose} />);
  await press("Large");
  await press("Yellow on black");
  await press("Read aloud");
  expect(captionDisplay.get()).toMatchObject({ size: "large", contrast: "high", announce: true });
  await press("Show captions");
  expect(captionDisplay.get().shown).toBe(false);
});

it("shows who said what in the band, and hides it on wish", async () => {
  await render(<CaptionBand lines={[line("1", "The slab is ready."), line("2", "Good.")]} live />);
  expect(button("Aditi Rao: The slab is ready.")).toBeDefined();
  expect(host.textContent).toContain("Aditi Rao The slab is ready.");
  await render(<CaptionBand lines={[]} live />);
  expect(host.textContent).toContain("Nobody has said anything yet.");
  await act(async () => captionDisplay.set({ shown: false }));
  expect(host.innerHTML).toBe("");
});
