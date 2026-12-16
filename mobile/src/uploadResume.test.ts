import { afterEach, expect, it, vi } from "vitest";

// T047 fix round 1: an upload that ran out of retries waits for the network
// and is revived when the app is active again or by the foreground probe.
const env = vi.hoisted(() => ({
  state: "active" as string,
  listener: null as ((state: string) => void) | null,
}));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return env.state;
    },
    addEventListener: (_: string, listener: (state: string) => void) => {
      env.listener = listener;
      return { remove: () => (env.listener = null) };
    },
  },
}));
vi.mock("expo-crypto", () => ({ digest: vi.fn(), CryptoDigestAlgorithm: { SHA256: "SHA-256" } }));
vi.mock("expo-file-system", () => ({}));
vi.mock("./client", () => ({ client: {} }));

import { listenForUploadResume } from "./mediaUploads";
import { mediaUploads, uploadProbeIntervalMs, uploadRetryDelays, UploadCancelledError } from "../../shared/communication/resumableUpload";
import { bytesSource, fakeMediaServer, sha256 } from "../../shared/communication/resumableUpload.cases";

const scope = { serverOrigin: "https://one.test", companyId: "c", userId: "u", conversationId: "room-a" };
const originalSleep = mediaUploads.sleep;
let stop: (() => void) | null = null;

afterEach(() => {
  stop?.();
  stop = null;
  mediaUploads.reset();
  mediaUploads.sleep = originalSleep;
  env.state = "active";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function until(check: () => boolean) {
  for (let i = 0; i < 500 && !check(); i++) await new Promise((r) => setTimeout(r, 1));
  expect(check()).toBe(true);
}

it("an upload waiting for the network resumes when the app becomes active", async () => {
  mediaUploads.sleep = (ms, signal, wake) =>
    ms !== null
      ? Promise.resolve()
      : new Promise<void>((resolve, reject) => {
          wake(resolve);
          signal.addEventListener("abort", () => reject(new UploadCancelledError()), { once: true });
        });
  stop = listenForUploadResume();
  const server = fakeMediaServer();
  server.fault(/parts\/2$/, () => Object.assign(new TypeError("Network request failed"), { status: 0 }), 1 + uploadRetryDelays.length);
  const running = mediaUploads.start(scope, bytesSource("a.txt", 40), { key: "native-active", transport: server.transport, sha256 });
  await until(() => mediaUploads.get("native-active")?.phase === "waiting" && server.calls.filter((c) => c.endsWith("/parts/2")).length === 1 + uploadRetryDelays.length);
  env.listener?.("background");
  await new Promise((r) => setTimeout(r, 10));
  expect(mediaUploads.get("native-active")?.phase).toBe("waiting");
  env.listener?.("active");
  await expect(running).resolves.toBe("med-1");
  expect(server.calls.filter((c) => c === "POST /conversations/room-a/media")).toHaveLength(1);
});

it("the probe wakes waiting uploads only in the foreground", () => {
  vi.useFakeTimers();
  const resume = vi.spyOn(mediaUploads, "resumeAll").mockImplementation(() => undefined);
  stop = listenForUploadResume();
  vi.advanceTimersByTime(uploadProbeIntervalMs);
  expect(resume).not.toHaveBeenCalled();
  vi.spyOn(mediaUploads, "snapshot").mockReturnValue([{ key: "k", scope, fileName: "a.txt", size: 1, phase: "waiting", sentBytes: 0 }]);
  env.state = "background";
  vi.advanceTimersByTime(uploadProbeIntervalMs);
  expect(resume).not.toHaveBeenCalled();
  env.state = "active";
  vi.advanceTimersByTime(uploadProbeIntervalMs);
  expect(resume).toHaveBeenCalledTimes(1);
  stop();
  stop = null;
  vi.advanceTimersByTime(uploadProbeIntervalMs * 3);
  expect(resume).toHaveBeenCalledTimes(1);
});
