// @vitest-environment happy-dom
// M9-T12.5: the red sign is there exactly as long as something is recorded, with a word and not only a colour.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readRecording } from "../../../../../shared/communication/callRecording";
import { RecordingSign } from "./RecordingSign";

vi.mock("react-native", async () => vi.importActual<typeof import("react-native")>("react-native-web"));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(async () => root.unmount()));

it("shows Recording while sound or pictures are saved, and nothing before and after", async () => {
  const seen: Record<string, boolean> = {};
  for (const state of ["consent_pending", "recording", "stopping", "processing"]) {
    await act(async () => root.render(<RecordingSign recording={readRecording({ id: "r1", state, noticeOnly: true })} />));
    seen[state] = !!host.querySelector('[aria-label="Recording"]');
    expect(host.textContent).toBe(seen[state] ? "Recording" : "");
  }
  expect(seen).toEqual({ consent_pending: false, recording: true, stopping: true, processing: false });
  await act(async () => root.render(<RecordingSign recording={null} />));
  expect(host.textContent).toBe("");
});
