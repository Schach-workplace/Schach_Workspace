// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Media from "./Media";
import { captureOwner, clearCaptures, setCaptureContext } from "./capture";
import { mediaUploads, UploadCancelledError } from "../../shared/communication/resumableUpload";
const env = vi.hoisted(() => ({
  owner: null as any,
  captureImage: vi.fn(),
  document: vi.fn(),
  library: vi.fn(),
  request: vi.fn(),
  upload: vi.fn(),
  putPart: vi.fn(),
  transfer: vi.fn(),
}));
vi.mock("./client", () => ({
  client: { endpoint: "https://test", userId: "u", generation: 0, request: env.request, upload: env.upload, putMediaPart: env.putPart },
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: env.document }));
vi.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: env.library,
  requestCameraPermissionsAsync: async () => ({ granted: true }),
  launchCameraAsync: env.captureImage,
}));
vi.mock("expo-crypto", () => ({
  randomUUID: () => "uuid",
  CryptoDigestAlgorithm: { SHA256: "sha256" },
  digest: async () => new ArrayBuffer(32),
}));
vi.mock("expo-sharing", () => ({}));
vi.mock("expo-file-system", () => {
  class File {
    uri: string;
    exists = true;
    size = 10;
    type = "image/png";
    constructor(...parts: any[]) {
      this.uri = parts
        .map((p) => (typeof p === "string" ? p : "cache"))
        .join("/");
    }
    copy() {}
    bytes() { return Promise.resolve(new Uint8Array(this.size)); }
    open() {
      return { offset: 0, readBytes: async (n: number) => new Uint8Array(n), close() {} };
    }
    delete() {
      this.exists = false;
    }
  }
  return { File, Paths: { cache: {} } };
});
vi.mock("expo-audio", () => ({
  AudioModule: {},
  RecordingPresets: { HIGH_QUALITY: {} },
  setAudioModeAsync: vi.fn(),
  useAudioRecorder: () => ({ isRecording: false }),
  useAudioPlayer: () => ({ play: vi.fn(), pause: vi.fn() }),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  StyleSheet: { create: (styles: unknown) => styles },
  ActivityIndicator: () => createElement("span"),
  View: ({ children }: { children: ReactNode }) =>
    createElement("div", {}, children),
  Text: ({ children, accessibilityRole }: { children: ReactNode; accessibilityRole?: string }) =>
    createElement("span", { role: accessibilityRole }, children),
  Image: ({ accessibilityLabel }: any) =>
    createElement("img", { alt: accessibilityLabel }),
  Button: ({ title, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled }, title),
}));
// Button now comes from the shared compat component; reuse this file's Button mock.
vi.mock("./ButtonCompat", async () => ({
  Button: ((await import("react-native")) as any).Button,
}));
vi.mock("./ConnectUI", async () => ({
  ui: {},
  Action: ((await import("react-native")) as any).Button,
}));
vi.mock("./RecordingVideo", () => ({
  default: ({ name }: { name: string }) => createElement("video", { "aria-label": name }),
}));
let root: Root, container: HTMLDivElement;
const scope = {
  serverOrigin: "https://test",
  companyId: "c",
  userId: "u",
  targetKind: "chat" as const,
  targetId: "conv",
};
const titles = () =>
  Array.from(container.querySelectorAll("button")).map((b) => b.textContent);
const button = (title: string) =>
  Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === title,
  )!;
const render = () =>
  act(async () =>
    root.render(
      createElement(Media, {
        company: "c",
        conversation: "conv",
        disabled: false,
        onSent: async () => {},
        onTransfer: env.transfer,
      }),
    ),
  );
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearCaptures();
  setCaptureContext({ ...scope, ready: true });
  env.owner = captureOwner(scope);
  env.captureImage.mockReset();
  env.document.mockReset();
  env.library.mockReset();
  env.request.mockReset();
  env.request.mockResolvedValue({});
  env.upload.mockReset();
  env.putPart.mockReset();
  env.transfer.mockReset();
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
});
it("offers distinctly labelled photo and file choosers without duplicates", async () => {
  await render();
  expect(titles()).toEqual([
    "Take photo",
    "Choose photo or video",
    "Choose file",
    "Record voice note",
  ]);
  expect(titles()).not.toContain("Choose attachment");
});
it("routes each chooser to its own picker and adopts the selection", async () => {
  await render();
  env.captureImage.mockResolvedValue({ canceled: true });
  await act(async () => button("Take photo").click());
  expect(env.captureImage).toHaveBeenCalledOnce();
  env.library.mockResolvedValue({
    canceled: false,
    assets: [{ uri: "picked", fileName: "site.png", mimeType: "image/png" }],
  });
  await act(async () => button("Choose photo or video").click());
  expect(env.library).toHaveBeenCalledWith(
    expect.objectContaining({ mediaTypes: ["images", "videos"] }),
  );
  expect(env.document).not.toHaveBeenCalled();
  expect(env.owner.state.file?.name).toBe("site.png");
  expect(env.owner.shouldPresentPreview()).toBe(true);
  env.owner.dismissPreview();
  expect(env.owner.shouldPresentPreview()).toBe(false);
  expect(container.querySelector("img")?.alt).toBe("Selected photo preview");
  // Image previews have nothing to play.
  expect(titles()).not.toContain("Play preview");
  expect(titles()).not.toContain("Pause preview");
  expect(button("Choose file").disabled).toBe(true);
});

it("retains a chosen video for its chat after the attachment sheet unmounts", async () => {
  await render();
  let returnFromPicker!: (result: unknown) => void;
  env.document.mockImplementation(() => new Promise((resolve) => { returnFromPicker = resolve; }));
  await act(async () => button("Choose file").click());
  await act(async () => root.unmount());
  setCaptureContext({ ...scope, ready: false });
  returnFromPicker({ canceled: false, assets: [{ uri: "video", name: "clip.mp4", mimeType: "video/mp4" }] });
  await act(async () => setCaptureContext({ ...scope, ready: true }));
  expect(env.owner.state.file?.name).toBe("clip.mp4");
  expect(env.owner.shouldPresentPreview()).toBe(true);
  root = createRoot(container);
  await render();
  expect(container.querySelector('video[aria-label="clip.mp4"]')).toBeTruthy();
});
it("shows playback controls only for audio or video selections", async () => {
  await render();
  env.document.mockResolvedValue({
    canceled: false,
    assets: [{ uri: "voice", name: "memo.m4a", mimeType: "audio/mp4" }],
  });
  await act(async () => button("Choose file").click());
  expect(env.document).toHaveBeenCalledOnce();
  expect(env.document).toHaveBeenCalledWith(expect.objectContaining({ copyToCacheDirectory: false }));
  expect(titles()).toContain("Play preview");
  expect(titles()).toContain("Pause preview");
});

it("opens a video preview with a file picker that did not provide a MIME type", async () => {
  await render();
  env.document.mockResolvedValue({
    canceled: false,
    assets: [{ uri: "video", name: "clip.mp4", mimeType: "application/octet-stream" }],
  });
  await act(async () => button("Choose file").click());
  expect(container.querySelector('video[aria-label="clip.mp4"]')).toBeTruthy();
  expect(titles()).not.toContain("Play preview");
});

it.each([
  ["memo.m4a", "audio/mp4", "audio"],
  ["clip.mp4", "video/mp4", "video"],
  ["photo.png", "image/png", "image"],
])("reports each upload stage for %s before sending", async (name, mimeType, kind) => {
  await render();
  env.document.mockResolvedValue({ canceled: false, assets: [{ uri: "file", name, mimeType }] });
  let releaseUpload!: () => void;
  env.upload.mockImplementation(() => new Promise<void>((resolve) => { releaseUpload = resolve; }));
  env.request.mockResolvedValue({ id: "asset" });
  await act(async () => button("Choose file").click());
  await act(async () => button("Send selected media").click());
  expect(container.textContent).toContain("Uploading " + kind);
  expect(env.request.mock.calls.some(([path]) => path.endsWith("/messages"))).toBe(false);
  await act(async () => releaseUpload());
  expect(env.transfer.mock.calls.map(([update]) => update?.stage)).toEqual([
    "preparing", "uploading", "checking", "sending", undefined,
  ]);
  expect(env.request.mock.calls.some(([path]) => path.endsWith("/messages"))).toBe(true);
});
function readinessBody(mediaScanning: unknown) {
  return {
    ready: false,
    features: {
      calls: { available: true },
      mediaScanning,
      pushAlerts: { available: true, android: true, ios: true },
    },
  };
}
it("explains that the server cannot scan files and re-checks before blocking a picker", async () => {
  let now = 7_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  let scanning: unknown = { available: false, reason: "unreachable" };
  env.request.mockImplementation(async (path: string) =>
    path.endsWith("/communication/readiness") ? readinessBody(scanning) : {},
  );
  await render();
  await act(async () => {});
  expect(env.request).toHaveBeenCalledWith("/companies/c/communication/readiness");
  const notice = container.querySelector('[role="alert"]');
  expect(notice?.textContent).toBe(
    "The file scanner is not responding right now, so attachments cannot be checked. Try again shortly.",
  );
  // Within the cache window a press keeps the picker closed without re-reading.
  await act(async () => button("Choose file").click());
  expect(env.document).not.toHaveBeenCalled();
  const reads = () =>
    env.request.mock.calls.filter(([path]) => path.endsWith("/communication/readiness")).length;
  expect(reads()).toBe(1);
  scanning = { available: true };
  now += 5_000;
  env.document.mockResolvedValue({ canceled: true, assets: null });
  await act(async () => button("Choose file").click());
  await act(async () => {});
  expect(reads()).toBe(2);
  expect(env.document).toHaveBeenCalledTimes(1);
  expect(container.textContent).not.toContain("The file scanner is not responding");
  vi.restoreAllMocks();
});

// T047.03: resumable upload in verified parts, with cancellation (web parity).
function multipartServer() {
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/media")) return { id: "m1", multipart: { partSize: 4, partCount: 3 } };
    if (path.endsWith("/parts")) return { state: "reserved", partSize: 4, partCount: 3, parts: [] };
    return { ok: true, id: "m1" };
  });
}

it("sends a file in verified parts, completes it and sends the message", async () => {
  await render();
  multipartServer();
  env.putPart.mockResolvedValue(undefined);
  env.document.mockResolvedValue({ canceled: false, assets: [{ uri: "file", name: "notes.txt", mimeType: "text/plain" }] });
  await act(async () => button("Choose file").click());
  await act(async () => button("Send selected media").click());
  await act(async () => {});
  expect(env.putPart.mock.calls.map(([, path]) => path)).toEqual([
    "/conversations/conv/media/m1/parts/1",
    "/conversations/conv/media/m1/parts/2",
    "/conversations/conv/media/m1/parts/3",
  ]);
  expect(env.putPart.mock.calls.every(([, , , digest]) => /^[0-9a-f]{64}$/.test(digest))).toBe(true);
  expect(env.upload).not.toHaveBeenCalled();
  const message = env.request.mock.calls.find(([path]) => path.endsWith("/messages"));
  expect(message?.[2]).toMatchObject({ mediaIds: ["m1"] });
});

it("cancels an upload in flight and asks the server to discard it", async () => {
  await render();
  multipartServer();
  env.putPart.mockImplementation((_company: string, path: string, _bytes: Uint8Array, _digest: string, signal: AbortSignal) =>
    path.endsWith("/parts/2")
      ? new Promise((_, reject) => {
          const abort = () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
          if (signal.aborted) abort();
          signal.addEventListener("abort", abort);
        })
      : Promise.resolve(),
  );
  env.document.mockResolvedValue({ canceled: false, assets: [{ uri: "file", name: "notes.txt", mimeType: "text/plain" }] });
  await act(async () => button("Choose file").click());
  await act(async () => button("Send selected media").click());
  await act(async () => {});
  await act(async () => button("Cancel upload").click());
  await act(async () => {});
  expect(env.request.mock.calls.some(([path, method]) => path.endsWith("/media/m1/abort") && method === "POST")).toBe(true);
  expect(env.request.mock.calls.some(([path]) => path.endsWith("/messages"))).toBe(false);
  expect(env.putPart.mock.calls.some(([, path]) => path.endsWith("/parts/3"))).toBe(false);
  expect(container.querySelector('[accessibilityRole="alert"], [role="alert"]')).toBeNull();
  expect(titles()).toContain("Send selected media");
});

it("keeps an upload that lost the connection waiting and resumes it when the app is back", async () => {
  await render();
  multipartServer();
  const originalSleep = mediaUploads.sleep;
  mediaUploads.sleep = (ms, signal, wake) =>
    ms !== null
      ? Promise.resolve()
      : new Promise<void>((resolve, reject) => {
          wake(resolve);
          signal.addEventListener("abort", () => reject(new UploadCancelledError()), { once: true });
        });
  let online = false;
  env.putPart.mockImplementation((_company: string, path: string) =>
    path.endsWith("/parts/2") && !online
      ? Promise.reject(Object.assign(new Error("Network request failed"), { status: 0 }))
      : Promise.resolve(),
  );
  try {
    env.document.mockResolvedValue({ canceled: false, assets: [{ uri: "file", name: "notes.txt", mimeType: "text/plain" }] });
    await act(async () => button("Choose file").click());
    await act(async () => button("Send selected media").click());
    for (let i = 0; i < 50 && !container.textContent?.includes("Waiting for the connection"); i++) {
      await act(async () => new Promise((r) => setTimeout(r, 2)));
    }
    expect(container.textContent).toContain("Waiting for the connection. The upload resumes automatically.");
    expect(titles()).toContain("Cancel upload");
    expect(env.request.mock.calls.some(([path]) => path.endsWith("/messages"))).toBe(false);
    online = true;
    await act(async () => mediaUploads.resumeAll());
    for (let i = 0; i < 50 && !env.request.mock.calls.some(([path]) => path.endsWith("/messages")); i++) {
      await act(async () => new Promise((r) => setTimeout(r, 2)));
    }
    const message = env.request.mock.calls.find(([path]) => path.endsWith("/messages"));
    expect(message?.[2]).toMatchObject({ mediaIds: ["m1"] });
    expect(env.request.mock.calls.filter(([path, method]) => path.endsWith("/media") && method === "POST")).toHaveLength(1);
  } finally {
    mediaUploads.sleep = originalSleep;
  }
});
