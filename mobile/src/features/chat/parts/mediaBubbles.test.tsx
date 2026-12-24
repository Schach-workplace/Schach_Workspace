// @vitest-environment happy-dom
// C-CHAT-02: files, photos and voice notes: every state has a text, no length before it is known.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileBubble } from "./FileBubble";
import { PhotoBubble } from "./PhotoBubble";
import { VoiceBubble, secondsAt, spokenLength } from "./VoiceBubble";

vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const show = (element: ReactElement) => act(async () => root.render(element));
function byLabel(label: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`Nothing is called ${label} in ${host.innerHTML}`);
  return found;
}
const press = (label: string) => act(async () => byLabel(label).click());
const iconNames = () => [...host.querySelectorAll("[data-icon]")].map((icon) => icon.getAttribute("data-icon"));
const frame = { name: "Vikram Desai", time: "10:04 am" };

const STATES = [
  ["uploading", "Uploading", "upload"],
  ["checking", "Checking the file", "security"],
  ["refused", "This file was refused", "notAllowed"],
  ["gone", "File is no longer available", "missing"],
] as const;

describe("FileBubble", () => {
  it("says name, kind and size, and a tap opens it", async () => {
    const onOpen = vi.fn();
    const onOptions = vi.fn();
    await show(<FileBubble {...frame} fileName="Rework list, December.xlsx" bytes={86 * 1024} onOpen={onOpen} onOptions={onOptions} />);
    expect(host.textContent).toContain("XLSX, 86 KB");
    await press("Vikram Desai: Rework list, December.xlsx, XLSX, 86 KB, 10:04 am");
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOptions).not.toHaveBeenCalled();
  });

  it.each([
    ["drawing.pdf", undefined, "PDF"],
    ["drawing", "application/pdf", "PDF"],
    ["photo", "image/jpeg", "JPG"],
    ["notes", "text/plain", "TXT"],
    ["model", undefined, "File"],
    ["Report 3.12", "application/pdf", "PDF"],
    ["list", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "File"],
  ])("takes the kind of %s with type %s from what is known, and invents no size", async (fileName, type, word) => {
    await show(<FileBubble {...frame} fileName={fileName} type={type} />);
    expect(byLabel(`Vikram Desai: ${fileName}, ${word}, 10:04 am`)).toBeTruthy();
  });

  it.each(STATES)("says %s with a text and a sign, and does not open", async (file, words, icon) => {
    const onOpen = vi.fn();
    const onOptions = vi.fn();
    await show(<FileBubble {...frame} fileName="drawing.pdf" file={file} onOpen={onOpen} onOptions={onOptions} />);
    expect(host.textContent).toContain(words);
    expect(iconNames()).toContain(icon);
    await press(`Vikram Desai: drawing.pdf, PDF, ${words}, 10:04 am`);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onOptions).toHaveBeenCalledTimes(1);
  });

  it("shows how far the upload is", async () => {
    await show(<FileBubble {...frame} own state="sending" fileName="drawing.pdf" file="uploading" progress={0.42} />);
    expect(byLabel("You: drawing.pdf, PDF, Uploading, 42%, 10:04 am, Sending")).toBeTruthy();
    await show(<FileBubble {...frame} own state="sending" fileName="drawing.pdf" file="uploading" progress={Number.NaN} />);
    expect(host.textContent).not.toContain("NaN");
  });
});

describe("PhotoBubble", () => {
  const source = { uri: "https://files.invalid/one.jpg" };

  it("opens the photo and speaks its words", async () => {
    const onOpen = vi.fn();
    await show(<PhotoBubble {...frame} source={source} captionWords="Slab, north side" onOpen={onOpen} />);
    await press("Vikram Desai: Photo, Slab, north side, 10:04 am");
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("says that it is loading while there is no picture", async () => {
    await show(<PhotoBubble {...frame} />);
    expect(byLabel("Vikram Desai: Photo, Loading the photo, 10:04 am").textContent).toContain("Loading the photo");
  });

  it.each(STATES)("says %s with a text and a sign", async (photo, words, icon) => {
    await show(<PhotoBubble {...frame} source={source} photo={photo} onOpen={vi.fn()} />);
    expect(byLabel(`Vikram Desai: Photo, ${words}, 10:04 am`).textContent).toContain(words);
    expect(iconNames()).toEqual([icon]);
    expect(host.querySelector("[role=button]")).toBeNull();
  });

  it("tries again after a failure", async () => {
    const onRetry = vi.fn();
    const onOpen = vi.fn();
    await show(<PhotoBubble {...frame} photo="failed" onRetry={onRetry} onOpen={onOpen} />);
    expect(host.textContent).toContain("Tap to try again.");
    await press("Vikram Desai: Photo, The photo could not be loaded, 10:04 am");
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe("VoiceBubble", () => {
  it("shows no number before the length is known", async () => {
    await show(<VoiceBubble {...frame} onToggle={vi.fn()} onSeek={vi.fn()} />);
    expect(byLabel("Vikram Desai: Voice note, 10:04 am")).toBeTruthy();
    expect(host.textContent).toBe("10:04 am");
    expect(host.querySelector("[role=slider]")).toBeNull();
    await show(<VoiceBubble {...frame} length={Number.NaN} onToggle={vi.fn()} />);
    expect(host.textContent).toBe("10:04 am");
  });

  it("shows the length, then the place while it plays", async () => {
    await show(<VoiceBubble {...frame} length={14.6} onToggle={vi.fn()} />);
    expect(host.textContent).toContain("0:14");
    expect(byLabel("Vikram Desai: Voice note, 14 seconds, 10:04 am")).toBeTruthy();
    await show(<VoiceBubble {...frame} length={14.6} position={5} playing onToggle={vi.fn()} onSeek={vi.fn()} />);
    expect(host.textContent).toContain("0:05");
    const place = byLabel("Place in the voice note");
    expect(place.getAttribute("aria-valuenow")).toBe("5");
    expect(place.getAttribute("aria-valuetext")).toBe("5 seconds of 14 seconds");
  });

  it("plays and pauses without opening the options", async () => {
    const onToggle = vi.fn();
    const onOptions = vi.fn();
    await show(<VoiceBubble {...frame} length={14} onToggle={onToggle} onOptions={onOptions} />);
    expect(iconNames()).toEqual(["play"]);
    await press("Play voice note from Vikram Desai");
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onOptions).not.toHaveBeenCalled();
    await press("Vikram Desai: Voice note, 14 seconds, 10:04 am");
    expect(onOptions).toHaveBeenCalledTimes(1);
    await show(<VoiceBubble {...frame} own length={14} playing onToggle={onToggle} />);
    expect(byLabel("Pause your voice note")).toBeTruthy();
    expect(iconNames()).toEqual(["pause"]);
  });

  it("says a failure and tries again", async () => {
    const onToggle = vi.fn();
    await show(<VoiceBubble {...frame} length={14} failed onToggle={onToggle} />);
    expect(host.querySelector("[role=alert]")?.textContent).toBe("This voice note could not be played.");
    await press("Try again, voice note from Vikram Desai");
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it.each(STATES)("says %s with a text, and cannot be played", async (note, words) => {
    await show(<VoiceBubble {...frame} note={note} onToggle={vi.fn()} />);
    expect(byLabel(`Vikram Desai: Voice note, ${words}, 10:04 am`).textContent).toContain(words);
    expect(host.querySelector("[role=button]")).toBeNull();
  });

  it("finds the second under the finger", () => {
    expect(secondsAt(60, 120, 14)).toBe(7);
    expect(secondsAt(-20, 120, 14)).toBe(0);
    expect(secondsAt(500, 120, 14)).toBe(14);
    expect(secondsAt(60, 0, 14)).toBe(0);
    expect(secondsAt(Number.NaN, 120, 14)).toBe(0);
  });

  it("speaks a length in words", () => {
    expect([0, 1, 60, 252, 3661].map(spokenLength)).toEqual([
      "0 seconds",
      "1 second",
      "1 minute",
      "4 minutes 12 seconds",
      "1 hour 1 minute 1 second",
    ]);
  });
});
