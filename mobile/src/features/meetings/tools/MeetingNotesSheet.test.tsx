// @vitest-environment happy-dom
// M9-T13.2: notes stay after closing the sheet, are saved only on request, and leaving asks.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LeaveWithNotesSheet } from "./LeaveWithNotesSheet";
import { MeetingNotesSheet } from "./MeetingNotesSheet";
import { createNoteDraft, type NoteDraft } from "./noteDraft";

const env = vi.hoisted(() => ({ share: vi.fn() }));
vi.mock("../../../shareDocument", () => ({ shareDocument: env.share }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => () => {}, MessageLayer: () => null }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

let draft: NoteDraft;
let root: Root;
let host: HTMLElement;
const onClose = vi.fn();
const onLeave = vi.fn();
// The part for files is loaded only when it is needed
const settle = () => act(async () => void (await vi.dynamicImportSettled()));
const showNotes = (open: boolean) =>
  act(async () => root.render(<MeetingNotesSheet open={open} draft={draft} onClose={onClose} />));
const field = () => host.querySelector<HTMLTextAreaElement>('[aria-label^="Notes"]')!;
const press = async (label: string) => {
  vi.setSystemTime(Date.now() + 500); // two presses at the same moment count as one
  await act(async () => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
  await settle();
};
const write = (words: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field()), "value")!.set!.call(field(), words);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T10:00:00Z") });
  vi.resetAllMocks();
  draft = createNoteDraft();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("keeps the notes when the sheet closes and opens again", async () => {
  await showNotes(true);
  expect(host.textContent).toContain("Only you can see this.");
  await write("Call the supplier");
  await press("Close");
  expect(onClose).toHaveBeenCalledOnce();
  await showNotes(false);
  await showNotes(true);
  expect(field().value).toBe("Call the supplier");
  expect(draft.read()).toBe("Call the supplier");
  expect(env.share).not.toHaveBeenCalled();
});

it("saves only written notes, and says when it did not work", async () => {
  await showNotes(true);
  await press("Save as file");
  expect(env.share).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Write a note first.");
  await write("Call the supplier");
  env.share.mockRejectedValueOnce(new Error("No space"));
  await press("Save as file");
  expect(host.textContent).toContain("The notes were not saved.");
  expect(field().value).toBe("Call the supplier");
});

it("asks before the notes are lost", async () => {
  draft.write("Call the supplier");
  await act(async () => root.render(<LeaveWithNotesSheet open draft={draft} onLeave={onLeave} onClose={onClose} />));
  expect(host.textContent).toContain("They are gone when you leave the meeting.");
  await press("Save as file");
  expect(env.share).toHaveBeenCalledOnce();
  expect(onLeave).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Check that the file is saved.");
  await press("Leave");
  expect(onLeave).toHaveBeenCalledOnce();
});
