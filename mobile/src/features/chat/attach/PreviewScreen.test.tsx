// @vitest-environment happy-dom
// M7-T08.4 and M7-T08.5: the preview, and that no chosen file gets lost on its way.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mediaUploads } from "../../../../../shared/communication/resumableUpload";
import { clearCaptures, setCaptureContext } from "../../../capture";
import { MessageProvider } from "../../../ui/Message";
import { AttachPages, AttachPanelSlot, AttachSlot } from "../slots/AttachSlot";
import { clearAttachments } from "./useAttachments";

const env = vi.hoisted(() => ({
  clock: 1_000_000,
  ids: 0,
  request: vi.fn(),
  library: vi.fn(),
  documents: vi.fn(),
  deleted: [] as string[],
  client: { endpoint: "https://test", userId: "u", generation: 0 },
}));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (fn: () => void) => useEffect(fn, [fn]) };
});
vi.mock("../../../client", () => ({
  client: Object.assign(env.client, { request: env.request, upload: vi.fn(), putMediaPart: vi.fn() }),
}));
vi.mock("../../../communicationReadiness", () => ({
  useCommunicationReadiness: () => ({ readiness: undefined, admit: async () => true }),
}));
vi.mock("./CameraScreen", () => ({ CameraScreen: () => null }));
vi.mock("expo-video", () => ({}));
vi.mock("expo-image-picker", () => ({ launchImageLibraryAsync: env.library }));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: env.documents }));
vi.mock("expo-crypto", () => ({
  randomUUID: () => `key-${++env.ids}`,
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
    delete() {
      env.deleted.push(this.uri);
    }
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 26, left: 0 }),
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Keyboard: {
      isVisible: () => false,
      metrics: () => undefined,
      dismiss: () => {},
      addListener: () => ({ remove() {} }),
    },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      isScreenReaderEnabled: async () => false,
      getRecommendedTimeoutMillis: async (time: number) => time,
      announceForAccessibility: () => {},
    },
  };
});

let root: Root;
let host: HTMLElement;
const onSent = vi.fn(async () => {});
const place = { company: "c", conversation: "room", open: "attach" as const, onClose: () => {} };
const find = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const found = find(label);
    if (!found) throw new Error(`Nothing is called ${label} in ${document.body.innerHTML}`);
    found.click();
  });
const pressWord = (word: string) =>
  act(async () => {
    const found = [...document.querySelectorAll<HTMLElement>('[role="button"]')].find((one) => one.textContent === word);
    if (!found) throw new Error(`No button ${word} in ${document.body.innerHTML}`);
    found.click();
  });
async function until(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 1)));
  expect(done(), document.body.textContent ?? "").toBe(true);
}
const messages = () =>
  env.request.mock.calls
    .filter(([path, method]) => String(path).endsWith("/messages") && method === "POST")
    .map(([, , body]) => body as { body: string; clientMessageId: string; mediaIds: string[] });
const photos = (...names: string[]) =>
  env.library.mockResolvedValue({
    canceled: false,
    assets: names.map((fileName) => ({ uri: `file:///${fileName}`, fileName, fileSize: 10, type: "image" })),
  });
const isMedia = (path: string) => path.endsWith("/media");

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  Object.assign(env, { ids: 0, deleted: [] });
  vi.spyOn(Date, "now").mockImplementation(() => (env.clock += 1000));
  let media = 0;
  env.request.mockImplementation(async (path: string) => (isMedia(path) ? { id: `m${++media}` } : {}));
  clearCaptures();
  setCaptureContext({ serverOrigin: "https://test", companyId: "c", userId: "u", ready: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <MessageProvider>
        <AttachSlot {...place} onSent={onSent} />
        <AttachPanelSlot {...place} />
        <AttachPages {...place} />
      </MessageProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  mediaUploads.reset();
  clearAttachments();
  vi.restoreAllMocks();
});

it("sends two photos with one caption as one message, in the chosen order", async () => {
  photos("a.jpg", "b.jpg");
  await press("Photos");
  await until(() => !!find("Send 2 photos"));
  expect(document.body.textContent).toContain("2 photos chosen");
  await press("Photo 2");
  await press("Move Photo 2 earlier");
  await act(async () => {
    const field = find("Add a caption") as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, " Slab, block B ");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Send 2 photos");
  await until(() => onSent.mock.calls.length === 1);
  expect(messages()).toEqual([{ body: "Slab, block B", clientMessageId: expect.any(String), mediaIds: ["m1", "m2"] }]);
  const names = env.request.mock.calls.filter(([path]) => isMedia(String(path))).map(([, , body]) => (body as { fileName: string }).fileName);
  expect(names).toEqual(["b.jpg", "a.jpg"]);
  // The copies are gone, and nothing waits any more
  expect(env.deleted).toHaveLength(2);
  expect(document.querySelector('[data-testid="chat-parcel"]')).toBeNull();
});

it("has no caption for a document, and says why Excel does not go", async () => {
  env.documents.mockResolvedValue({
    canceled: false,
    assets: [
      { uri: "content://1", name: "plan.pdf", size: 10 },
      { uri: "content://2", name: "rates.xlsx", size: 10 },
    ],
  });
  await press("File");
  await until(() => !!find("Send file"));
  expect(find("Add a caption")).toBeNull();
  expect(document.body.textContent).toContain("Excel files cannot be sent yet");
  await press("Send file");
  await until(() => messages().length === 1);
  expect(messages()[0]).toMatchObject({ body: "plan.pdf", mediaIds: ["m1"] });
});

it("keeps the file when it fails, and sends the same message with Try again", async () => {
  photos("a.jpg");
  let refuse = true;
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (isMedia(path)) return { id: "m1" };
    if (path.endsWith("/messages") && method === "POST" && refuse) throw Object.assign(new Error("offline"), { status: 0 });
    return {};
  });
  await press("Photos");
  await until(() => !!find("Send photo"));
  await press("Send photo");
  await until(() => !!document.body.textContent?.includes("Not sent. Check your connection."));
  expect(env.deleted).toEqual([]);
  refuse = false;
  await pressWord("Try again");
  await until(() => onSent.mock.calls.length === 1);
  const [first, second] = messages();
  expect(second).toEqual(first);
  // Uploaded only once
  expect(env.request.mock.calls.filter(([path]) => isMedia(String(path)))).toHaveLength(1);
});

it("lets the files wait after going back, and throws them away only after a question", async () => {
  photos("a.jpg");
  await press("Photos");
  await until(() => !!find("Send photo"));
  await press("Go back");
  expect(document.body.textContent).toContain("1 file is ready to send.");
  await pressWord("Open");
  await press("Throw away");
  expect(document.body.textContent).toContain("Throw this file away?");
  expect(env.deleted).toEqual([]);
  await pressWord("Throw away");
  expect(env.deleted).toHaveLength(1);
  expect(document.body.textContent).not.toContain("ready to send");
});
