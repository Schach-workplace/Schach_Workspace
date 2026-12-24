// @vitest-environment happy-dom
// U-CHAT-06: a file on its way into a chat. The recorder has its own tests (useVoiceRecorder.test.tsx).
import { File } from "expo-file-system";
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mediaUploads, UploadCancelledError } from "../../../../../shared/communication/resumableUpload";
import { clearCaptures, setCaptureContext } from "../../../capture";
import { useChatUpload } from "./useChatUpload";

type Part = { number: number; size: number };
const env = vi.hoisted(() => ({
  ids: 0,
  parts: [] as { number: number; size: number }[],
  request: vi.fn(),
  putPart: vi.fn(),
  admit: vi.fn(),
  client: { endpoint: "https://test", userId: "u", generation: 0 },
}));
vi.mock("../../../client", () => ({
  client: Object.assign(env.client, { request: env.request, upload: vi.fn(), putMediaPart: env.putPart }),
}));
vi.mock("../../../communicationReadiness", () => ({
  useCommunicationReadiness: () => ({ readiness: undefined, admit: env.admit }),
}));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-image-picker", () => ({}));
vi.mock("expo-crypto", () => ({
  randomUUID: () => `key-${++env.ids}`,
  CryptoDigestAlgorithm: { SHA256: "sha256" },
  digest: async () => new ArrayBuffer(32),
}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: {} },
  File: class {
    exists = true;
    size = 10;
    constructor(public uri: string) {}
    bytes() {
      return Promise.resolve(new Uint8Array(this.size));
    }
    open() {
      return { offset: 0, readBytes: async (count: number) => new Uint8Array(count), close() {} };
    }
    delete() {
      this.exists = false;
    }
  },
}));

let state: ReturnType<typeof useChatUpload>;
let root: Root;
const onSent = vi.fn(async () => {});
const onTransfer = vi.fn();
const originalSleep = mediaUploads.sleep;

function Probe() {
  const upload = useChatUpload({ company: "c", conversation: "conv", onSent, onTransfer });
  useLayoutEffect(() => {
    state = upload;
  });
  return null;
}
const posts = (end: string) =>
  env.request.mock.calls.filter(([path, method]) => String(path).endsWith(end) && method === "POST");
const sentParts = () => env.putPart.mock.calls.map(([, path]) => Number(String(path).split("/").pop()));
const send = () => act(async () => state.send());
async function until(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 1)));
  expect(done()).toBe(true);
}
/** The server keeps every part that it took, like the real one. */
const takePart = async (_company: string, path: string, bytes: Uint8Array) => {
  const part: Part = { number: Number(path.split("/").pop()), size: bytes.length };
  env.parts.push(part);
};

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.ids = 0;
  env.parts = [];
  env.client.generation = 0;
  env.admit.mockResolvedValue(true);
  env.putPart.mockImplementation(takePart);
  env.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/media")) return { id: "m1", multipart: { partSize: 4, partCount: 3 } };
    if (path.endsWith("/parts")) return { state: "reserved", partSize: 4, partCount: 3, parts: [...env.parts] };
    return { ok: true };
  });
  clearCaptures();
  setCaptureContext({ serverOrigin: "https://test", companyId: "c", userId: "u", ready: true });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
  await act(async () => state.keep(new File("file"), "notes.txt", "text/plain"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  mediaUploads.reset();
  mediaUploads.sleep = originalSleep;
  clearCaptures();
});

it("goes on from the last part after a broken upload, with one file and one message", async () => {
  let broken = false;
  env.putPart.mockImplementation(async (company: string, path: string, bytes: Uint8Array) => {
    if (path.endsWith("/parts/2") && !broken) {
      broken = true;
      throw Object.assign(new Error("The part was refused."), { status: 422 });
    }
    return takePart(company, path, bytes);
  });
  await send();
  expect(state).toMatchObject({ error: "The part was refused.", retry: true, busy: false, name: "notes.txt" });
  expect(posts("/messages")).toHaveLength(0);
  await send();
  expect(sentParts()).toEqual([1, 2, 2, 3]);
  expect(posts("/media")).toHaveLength(1);
  expect(posts("/messages").map(([, , body]) => body)).toEqual([
    { body: "notes.txt", clientMessageId: "key-1", mediaIds: ["m1"] },
  ]);
  expect(state).toMatchObject({ file: null, retry: false, error: "", busy: false });
  expect(onSent).toHaveBeenCalledOnce();
  expect(onTransfer).toHaveBeenLastCalledWith(null);
});

it("waits for the connection and goes on by itself", async () => {
  // The short waits are over at once; the last one waits until the phone is back.
  mediaUploads.sleep = (ms, signal, wake) =>
    ms !== null
      ? Promise.resolve()
      : new Promise<void>((resolve, reject) => {
          wake(resolve);
          signal.addEventListener("abort", () => reject(new UploadCancelledError()), { once: true });
        });
  let online = false;
  env.putPart.mockImplementation(async (company: string, path: string, bytes: Uint8Array) => {
    if (path.endsWith("/parts/2") && !online) throw Object.assign(new Error("Network request failed"), { status: 0 });
    return takePart(company, path, bytes);
  });
  await act(async () => void state.send());
  await until(() => state.waiting);
  expect(state).toMatchObject({ percent: 40, canCancel: true, busy: true });
  online = true;
  await act(async () => mediaUploads.resumeAll());
  await until(() => posts("/messages").length === 1);
  await until(() => !state.busy);
  expect(sentParts().filter((part) => part === 1)).toHaveLength(1);
  expect(state.file).toBeNull();
});

it("stops an upload, keeps the file and starts again with a new one", async () => {
  mediaUploads.sleep = (_ms, signal) =>
    new Promise<void>((_resolve, reject) =>
      signal.addEventListener("abort", () => reject(new UploadCancelledError()), { once: true }),
    );
  env.putPart.mockRejectedValueOnce(Object.assign(new Error("Network request failed"), { status: 0 }));
  await act(async () => void state.send());
  await until(() => state.waiting);
  await act(async () => state.cancel());
  await until(() => !state.busy);
  expect(state).toMatchObject({ name: "notes.txt", error: "", retry: false });
  expect(posts("/m1/abort")).toHaveLength(1);
  expect(posts("/messages")).toHaveLength(0);
  await send();
  expect(posts("/messages").map(([, , body]) => body)).toMatchObject([{ clientMessageId: "key-2" }]);
});

it("sends one message for two presses", async () => {
  await act(async () => {
    await Promise.all([state.send(), state.send()]);
  });
  expect(posts("/media")).toHaveLength(1);
  expect(posts("/messages")).toHaveLength(1);
});

it("sends nothing while files cannot be checked", async () => {
  env.admit.mockResolvedValue(false);
  await send();
  await act(async () => state.chooseFile());
  expect(env.request).not.toHaveBeenCalled();
  expect(state.name).toBe("notes.txt");
});

it("sends no message when the company changed during the upload", async () => {
  env.putPart.mockImplementation(async (company: string, path: string, bytes: Uint8Array) => {
    if (path.endsWith("/parts/3")) env.client.generation = 1;
    return takePart(company, path, bytes);
  });
  await send();
  expect(posts("/messages")).toHaveLength(0);
  expect(onSent).not.toHaveBeenCalled();
  expect(state.error).toBe("Company or conversation changed.");
});

it("throws the chosen file away", async () => {
  await act(async () => state.discard());
  expect(state).toMatchObject({ file: null, name: "" });
  await send();
  expect(env.request).not.toHaveBeenCalled();
});
