// @vitest-environment happy-dom
// U-CHAT-06: a file from the camera, the photos or the files of the phone, up to its message. Holds the cases of
// src/Media.test.tsx that need the real file owner and the real question about the file scanner.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mediaUploads } from "../../../../../shared/communication/resumableUpload";
import { captureOwner, clearCaptures, setCaptureContext } from "../../../capture";
import { useChatUpload } from "./useChatUpload";

const env = vi.hoisted(() => ({
  camera: vi.fn(),
  photos: vi.fn(),
  files: vi.fn(),
  request: vi.fn(),
  upload: vi.fn(),
  putPart: vi.fn(),
}));
vi.mock("../../../client", () => ({
  client: {
    endpoint: "https://test", userId: "u", generation: 0,
    request: env.request, upload: env.upload, putMediaPart: env.putPart,
  },
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: env.files }));
vi.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: async () => ({ granted: true }),
  launchCameraAsync: env.camera,
  launchImageLibraryAsync: env.photos,
}));
vi.mock("expo-crypto", () => ({
  randomUUID: () => crypto.randomUUID(),
  CryptoDigestAlgorithm: { SHA256: "sha256" },
  digest: async () => new ArrayBuffer(32),
}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  File: class {
    uri: string;
    exists = true;
    size = 10;
    constructor(...parts: string[]) {
      this.uri = parts.join("/");
    }
    async copy() {}
    async bytes() {
      return new Uint8Array(this.size);
    }
    open() {
      return { offset: 0, readBytes: async (count: number) => new Uint8Array(count), close() {} };
    }
    delete() {
      this.exists = false;
    }
  },
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return { ...web, Platform: { ...web.Platform, OS: "android" } };
});

const who = { serverOrigin: "https://test", companyId: "c", userId: "u" };
const owner = () => captureOwner({ ...who, targetKind: "chat", targetId: "conv" });
const onTransfer = vi.fn();
let state: ReturnType<typeof useChatUpload>;
let root: Root;
function Probe() {
  const upload = useChatUpload({ company: "c", conversation: "conv", onSent: async () => {}, onTransfer });
  useLayoutEffect(() => {
    state = upload;
  });
  return null;
}
const open = () => {
  root = createRoot(document.createElement("div"));
  return act(async () => root.render(createElement(Probe)));
};
const chosen = (name: string, mimeType: string) => ({ canceled: false, assets: [{ uri: "picked", name, mimeType }] });
const messages = () => env.request.mock.calls.filter(([path]) => String(path).endsWith("/messages"));

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  env.request.mockResolvedValue({});
  clearCaptures();
  setCaptureContext({ ...who, ready: true });
  await open();
});
afterEach(async () => {
  await act(async () => root.unmount());
  mediaUploads.reset();
  clearCaptures();
  vi.restoreAllMocks();
});

it("opens the camera, the photos or the files, and keeps what was chosen", async () => {
  env.camera.mockResolvedValue({ canceled: true });
  await act(async () => state.takePhoto());
  expect(env.camera).toHaveBeenCalledOnce();
  expect(state.file).toBeNull();
  env.photos.mockResolvedValue({
    canceled: false,
    assets: [{ uri: "picked", fileName: "site.png", mimeType: "image/png" }],
  });
  await act(async () => state.chooseFromGallery());
  expect(env.photos).toHaveBeenCalledWith(expect.objectContaining({ mediaTypes: ["images", "videos"] }));
  expect(env.files).not.toHaveBeenCalled();
  expect(state).toMatchObject({ name: "site.png", kind: "image" });
  expect(owner().shouldPresentPreview()).toBe(true);
  owner().dismissPreview();
  expect(owner().shouldPresentPreview()).toBe(false);
  env.files.mockResolvedValue(chosen("memo.m4a", "audio/mp4"));
  await act(async () => state.chooseFile());
  expect(env.files).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ copyToCacheDirectory: false }));
  expect(state).toMatchObject({ name: "memo.m4a", kind: "audio" });
});

it("knows a video by its name when the phone does not say what it is", async () => {
  env.files.mockResolvedValue(chosen("clip.mp4", "application/octet-stream"));
  await act(async () => state.chooseFile());
  expect(state).toMatchObject({ name: "clip.mp4", kind: "video" });
  expect(owner().state.file?.mime).toBe("video/mp4");
});

it("keeps a video for its chat when the page closed while the files of the phone were open", async () => {
  let comeBack: (result: unknown) => void = () => {};
  env.files.mockImplementation(() => new Promise((resolve) => (comeBack = resolve)));
  await act(async () => void state.chooseFile());
  await vi.waitFor(() => expect(env.files).toHaveBeenCalled());
  await act(async () => root.unmount());
  // The app was behind the files, so the access is checked before the file is kept
  setCaptureContext({ ...who, ready: false });
  comeBack(chosen("clip.mp4", "video/mp4"));
  await act(async () => {});
  expect(owner().state.file).toBeNull();
  setCaptureContext({ ...who, ready: true });
  await vi.waitFor(() => expect(owner().state.file?.name).toBe("clip.mp4"));
  expect(owner().shouldPresentPreview()).toBe(true);
  await open();
  expect(state).toMatchObject({ name: "clip.mp4", kind: "video" });
});

it.each([
  ["memo.m4a", "audio/mp4", "audio"],
  ["clip.mp4", "video/mp4", "video"],
  ["photo.png", "image/png", "image"],
])("names each step of %s before it is sent", async (name, mimeType, kind) => {
  let uploaded: () => void = () => {};
  env.upload.mockImplementation(() => new Promise<void>((resolve) => (uploaded = resolve)));
  env.request.mockResolvedValue({ id: "asset" });
  env.files.mockResolvedValue(chosen(name, mimeType));
  await act(async () => state.chooseFile());
  await act(async () => void state.send());
  await vi.waitFor(() => expect(env.upload).toHaveBeenCalled());
  expect(state.transfer).toEqual({ fileName: name, kind, stage: "uploading" });
  expect(messages()).toHaveLength(0);
  await act(async () => uploaded());
  await vi.waitFor(() => expect(onTransfer).toHaveBeenLastCalledWith(null));
  expect(onTransfer.mock.calls.map(([step]) => step?.stage)).toEqual([
    "preparing", "uploading", "checking", "sending", undefined,
  ]);
  expect(messages()).toHaveLength(1);
});

it("sends every part with its check sum", async () => {
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/media")) return { id: "m1", multipart: { partSize: 4, partCount: 3 } };
    if (path.endsWith("/parts")) return { state: "reserved", partSize: 4, partCount: 3, parts: [] };
    return {};
  });
  env.files.mockResolvedValue(chosen("notes.txt", "text/plain"));
  await act(async () => state.chooseFile());
  await act(async () => state.send());
  expect(env.putPart.mock.calls.map(([, path]) => path)).toEqual([
    "/conversations/conv/media/m1/parts/1",
    "/conversations/conv/media/m1/parts/2",
    "/conversations/conv/media/m1/parts/3",
  ]);
  for (const [, , , sum] of env.putPart.mock.calls) expect(sum).toMatch(/^[0-9a-f]{64}$/);
  expect(env.upload).not.toHaveBeenCalled();
  expect(messages()[0][2]).toMatchObject({ mediaIds: ["m1"] });
});

it("says that files cannot be checked, and asks again before it stays closed", async () => {
  await act(async () => root.unmount());
  let now = 7_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  let scanning: unknown = { available: false, reason: "unreachable" };
  const readiness = "/companies/c/communication/readiness";
  env.request.mockReset().mockImplementation(async (path: string) =>
    path === readiness
      ? {
          ready: false,
          features: {
            calls: { available: true },
            mediaScanning: scanning,
            pushAlerts: { available: true, android: true, ios: true },
          },
        }
      : {},
  );
  env.files.mockResolvedValue({ canceled: true, assets: null });
  const reads = () => env.request.mock.calls.filter(([path]) => path === readiness).length;
  await open();
  await vi.waitFor(() => expect(state.scanningUnavailable).toContain("The file scanner is not responding right now"));
  // The answer of the server is 5 seconds old at most: asked too soon, it says the same
  await act(async () => state.chooseFile());
  expect(env.files).not.toHaveBeenCalled();
  expect(reads()).toBe(1);
  scanning = { available: true };
  now += 5000;
  await act(async () => state.chooseFile());
  expect(reads()).toBe(2);
  expect(env.files).toHaveBeenCalledOnce();
  expect(state.scanningUnavailable).toBe("");
});
