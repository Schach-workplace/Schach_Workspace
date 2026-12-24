// @vitest-environment happy-dom
// C-CALL-11: More in a call shows only what works and what this person may do. Also the sheet Sound.
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CallToolsSheet, type CallToolsSheetProps } from "./CallToolsSheet";
import { SoundSheet } from "./SoundSheet";
import type { AudioRoutes } from "./useAudioRoutes";

vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, title, error, children }: { open: boolean; title: string; error?: string; children: ReactNode }) =>
    open ? createElement("section", { role: "dialog" }, title, children, error) : null,
}));
vi.mock("./useAudioRoutes", () => ({}));
vi.mock("./useCallRecording", () => ({}));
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
const onClose = vi.fn();
const render = (node: ReactElement) => act(async () => root.render(node));
const show = (props: Partial<CallToolsSheetProps>) => render(<CallToolsSheet open onClose={onClose} {...props} />);
const labels = () => [...host.querySelectorAll('[role="button"], [role="switch"], [role="radio"]')].map((one) => one.getAttribute("aria-label"));
const press = (label: string) =>
  act(async () => {
    const found = [...host.querySelectorAll<HTMLElement>("[aria-label]")].find((one) => one.getAttribute("aria-label")!.startsWith(label));
    if (!found) throw new Error(`Nothing says "${label}": ${labels().join(" | ")}`);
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

it("has only the tools it is given", async () => {
  await show({ onChat: vi.fn() });
  expect(labels()).toEqual(["Chat"]);
  await show({
    onPeople: vi.fn(), onChat: vi.fn(), captions: { on: false, onPress: vi.fn() }, recording: { record: vi.fn() },
    onSwitchCamera: vi.fn(), speaker: { large: false, onChange: vi.fn() }, onEndForAll: vi.fn(),
  });
  expect(labels()).toEqual([
    "People", "Chat", "Captions", "Record", "Switch camera", "Large speaker", "End for everyone, Nobody can go on here",
  ]);
});

it("closes and does what was tapped", async () => {
  const record = vi.fn();
  await show({ recording: { record } });
  await press("Record");
  expect(onClose).toHaveBeenCalledOnce();
  expect(record).toHaveBeenCalledOnce();
});

it("stops a recording only for a person with the right, and lets me take back my consent", async () => {
  const withdraw = vi.fn();
  await show({ recording: { withdraw } });
  expect(labels()).toEqual(["Take back my consent, The recording stops"]);
  await press("Take back my consent");
  expect(withdraw).toHaveBeenCalledOnce();
  await show({ recording: { stop: vi.fn() } });
  expect(labels()).toEqual(["Stop recording"]);
});

it("switches the large speaker and push to talk", async () => {
  const onSpeaker = vi.fn();
  const onTalk = vi.fn();
  await show({ speaker: { large: true, onChange: onSpeaker }, pushToTalk: { on: false, onChange: onTalk } });
  await press("Show everyone");
  expect(onSpeaker).toHaveBeenCalledWith(false);
  await press("Push to talk");
  expect(onTalk).toHaveBeenCalledWith(true);
});

const routes = (more: Partial<AudioRoutes> = {}): AudioRoutes => ({
  loading: false,
  choices: [
    { route: "earpiece", kind: "earpiece", name: "Phone at the ear", inUse: true },
    { route: "speaker", kind: "speaker", name: "Speaker", inUse: false },
  ],
  choose: vi.fn(async () => true),
  ...more,
});

it("chooses the sound with one tap and closes", async () => {
  const sound = routes();
  await render(<SoundSheet open onClose={onClose} routes={sound} />);
  expect(host.querySelectorAll('[role="radio"][aria-checked="true"]')).toHaveLength(1);
  await press("Speaker");
  expect(sound.choose).toHaveBeenCalledExactlyOnceWith("speaker");
  expect(onClose).toHaveBeenCalledOnce();
});

it("stays open and says it when the sound did not change", async () => {
  await render(<SoundSheet open onClose={onClose} routes={routes({ choose: async () => false })} />);
  await press("Speaker");
  expect(host.textContent).toContain("The sound did not change. Try again.");
  expect(onClose).not.toHaveBeenCalled();
});

it("waits for the outputs, and has the list of the iPhone", async () => {
  await render(<SoundSheet open onClose={onClose} routes={routes({ loading: true })} />);
  expect(host.textContent).toContain("Looking for your devices…");
  const openPicker = vi.fn(async () => true);
  await render(<SoundSheet open onClose={onClose} routes={routes({ openPicker })} />);
  await press("Other");
  expect(openPicker).toHaveBeenCalledOnce();
});
