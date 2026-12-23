// @vitest-environment happy-dom
// C-UI-06: files: waiting, running, failed, try again.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileRow } from "./FileRow";
import { PhotoTile } from "./PhotoTile";
import { UploadProgress } from "./UploadProgress";

const announce = vi.hoisted(() => vi.fn());

// Every icon becomes <i data-icon="its name">
vi.mock("./icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) =>
        (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return { ...web, AccessibilityInfo: { announceForAccessibility: announce } };
});

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  announce.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const show = (element: ReactElement) => act(async () => root.render(element));
function find(selector: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`Nothing matches ${selector} in ${host.innerHTML}`);
  return found;
}
const byLabel = (label: string) => find(`[aria-label="${label}"]`);
const press = (label: string) => act(async () => byLabel(label).click());
const iconNames = () => [...host.querySelectorAll("[data-icon]")].map((icon) => icon.getAttribute("data-icon"));

describe("FileRow", () => {
  it("says name, kind and size, and opens the file", async () => {
    const onPress = vi.fn();
    await show(<FileRow name="Podium drawings, rev C" type="application/pdf" size={4.2 * 1024 * 1024} onPress={onPress} />);
    await press("Podium drawings, rev C, PDF, 4.2 MB");
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(iconNames()).toEqual(["document", "open"]);
  });

  it.each([
    ["Pour schedule.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "XLSX", "sheetFile"],
    ["receipt", "image/jpeg", "JPG", "picture"],
    ["notes", "text/plain", "TXT", "document"],
    ["model", "application/octet-stream", "File", "document"],
    ["Site checklist", "PDF", "PDF", "document"],
  ])("shows %s of type %s as %s", async (name, type, word, icon) => {
    await show(<FileRow name={name} type={type} />);
    expect(byLabel(`${name}, ${word}`)).toBeTruthy();
    expect(iconNames()).toEqual([icon]);
  });

  it("removes without opening", async () => {
    const onPress = vi.fn();
    const onRemove = vi.fn();
    await show(<FileRow name="Receipt" type="JPG" size="1.8 MB" onPress={onPress} onRemove={onRemove} />);
    await press("Remove Receipt");
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });

  it.each([
    ["waiting", "Waiting for internet", "offline"],
    ["uploading", "Uploading", "upload"],
    ["checking", "Checking the file", "security"],
    ["failed", "Not uploaded", "failed"],
    ["unavailable", "Cannot be opened", "notAllowed"],
  ] as const)("shows %s as a word and a shape", async (state, words, icon) => {
    await show(<FileRow name="Receipt" type="JPG" state={state} />);
    expect(byLabel(`Receipt, JPG, ${words}`).textContent).toBe(`ReceiptJPG${words}`);
    expect(iconNames()).toContain(icon);
  });
});

describe("PhotoTile", () => {
  const source = { uri: "https://files.invalid/one.jpg" };

  it("opens and removes with two targets", async () => {
    const onPress = vi.fn();
    const onRemove = vi.fn();
    await show(<PhotoTile source={source} spokenLabel="Receipt, photo 1" onPress={onPress} onRemove={onRemove} />);
    await press("Remove Receipt, photo 1");
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    await press("Receipt, photo 1");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("says its place when it is chosen", async () => {
    await show(<PhotoTile source={source} spokenLabel="Site, photo 2" chosen={0} onPress={vi.fn()} />);
    expect(byLabel("Site, photo 2").getAttribute("aria-selected")).toBe("false");
    await show(<PhotoTile source={source} spokenLabel="Site, photo 2" chosen={1} onPress={vi.fn()} />);
    const tile = byLabel("Site, photo 2, chosen, number 1");
    expect(tile.getAttribute("aria-selected")).toBe("true");
    expect(tile.textContent).toBe("1");
  });

  it("is a picture without a press", async () => {
    await show(<PhotoTile source={source} spokenLabel="Proof, photo 1" />);
    expect(byLabel("Proof, photo 1").getAttribute("role")).toBe("img");
    expect(host.querySelector("[role=button]")).toBeNull();
  });
});

describe("UploadProgress", () => {
  it("waits for the internet and can be stopped", async () => {
    const onCancel = vi.fn();
    await show(<UploadProgress name="Receipt" state="waiting" progress={0.4} onCancel={onCancel} onRetry={vi.fn()} />);
    expect(host.textContent).toContain("Waiting for internet. It goes on by itself.");
    expect(host.textContent).not.toContain("Try again");
    expect(find("[role=progressbar]").getAttribute("aria-valuenow")).toBe("40");
    await press("Stop the upload of Receipt");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("shows how far it is", async () => {
    await show(<UploadProgress name="Receipt" state="uploading" progress={0.42} />);
    expect(host.textContent).toContain("42% uploaded");
    expect(byLabel("Upload of Receipt").getAttribute("aria-valuetext")).toBe("42%");
  });

  it.each([undefined, Number.NaN])("runs without a wrong number when the progress is %s", async (progress) => {
    await show(<UploadProgress name="Receipt" state="uploading" progress={progress} />);
    expect(host.textContent).toMatch(/Uploading|0% uploaded/);
    expect(host.textContent).not.toContain("NaN");
  });

  it("tells a failure aloud, stays, and tries again", async () => {
    const onRetry = vi.fn();
    const onCancel = vi.fn();
    const parts = { name: "Receipt", onRetry, onCancel };
    await show(<UploadProgress {...parts} state="uploading" progress={0.9} />);
    await show(<UploadProgress {...parts} state="failed" progress={0.9} error="The file is too large. Choose a smaller one." />);
    expect(find("[role=alert]").textContent).toBe("The file is too large. Choose a smaller one.");
    expect(host.querySelector("[role=progressbar]")).toBeNull();
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith("Receipt. The file is too large. Choose a smaller one.");
    await press("Try again, Receipt");
    expect(onRetry).toHaveBeenCalledTimes(1);
    await press("Remove Receipt");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("says what to do when the failure has no words", async () => {
    await show(<UploadProgress name="Receipt" state="failed" />);
    expect(find("[role=alert]").textContent).toBe("Could not upload. Check your connection.");
  });

  it("does not speak every percent, only the end", async () => {
    for (const progress of [0.1, 0.5, 0.9]) {
      await show(<UploadProgress name="Receipt" state="uploading" progress={progress} />);
    }
    expect(announce).not.toHaveBeenCalled();
    await show(<UploadProgress name="Receipt" state="clean" onCancel={vi.fn()} />);
    expect(announce).toHaveBeenCalledWith("Receipt. Uploaded");
    expect(host.querySelector("[role=button]")).toBeNull();
  });
});
