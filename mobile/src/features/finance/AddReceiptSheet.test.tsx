// @vitest-environment happy-dom
// One more receipt for an expense: the person looks first, it is sent once, and after a lost answer the app looks at
// the expense before it sends again. Has the case of CaptureControl.test for expenses.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CaptureOwner, type CaptureScope } from "../../captureOwner";
import { AddReceiptSheet } from "./AddReceiptSheet";

const env = vi.hoisted(() => ({
  client: { generation: 1, endpoint: "https://x.test", request: vi.fn() },
  owner: null as any,
  append: vi.fn(),
  camera: vi.fn(),
  choose: vi.fn(),
  say: vi.fn(),
  openSettings: vi.fn(),
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("expo-file-system", () => ({ File: class {}, Paths: {} }));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-image-picker", () => ({}));
vi.mock("../../client", () => ({ client: env.client, NativeApiError: class extends Error {} }));
vi.mock("../../capture", () => ({
  captureOwner: () => env.owner,
  appendCapture: env.append,
  captureImage: env.camera,
  chooseCapture: env.choose,
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({}) }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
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
    Platform: { ...web.Platform, OS: "android" },
    Linking: { openSettings: env.openSettings },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const scope: CaptureScope = {
  serverOrigin: "https://x.test", companyId: "c", userId: "me", targetKind: "expense", targetId: "e",
};
const lost = () => Object.assign(new Error("Network request failed"), { status: 0 });
const deleted = vi.fn();
const onAdded = vi.fn(async () => {});
const onClose = vi.fn();
type Receipt = { id: string; fileName: string; size: number; uploadedBy: string };
let there: Receipt[]; // on the server
let root: Root;
let host: HTMLElement;
const arrive = async () => {
  there.push({ id: "n" + there.length, fileName: "bill.pdf", size: 1200, uploadedBy: "me" });
};
const settle = (step: () => void = () => {}) =>
  act(async () => {
    step();
    await vi.advanceTimersByTimeAsync(500);
  });
const show = (open = true, receipts: { id: string }[] = []) =>
  settle(() =>
    root.render(<AddReceiptSheet open={open} scope={scope} receipts={receipts} onAdded={onAdded} onClose={onClose} />),
  );
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  settle(() => {
    const button = all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.resetAllMocks();
  env.client.generation = 1;
  env.client.request.mockImplementation(async () => ({ expense: { id: "e", receipts: [...there] } }));
  env.owner = new CaptureOwner(scope);
  env.choose.mockImplementation(async () =>
    env.owner.select({ uri: "file:///bill.pdf", name: "bill.pdf", mime: "application/pdf", size: 1200, delete: deleted }),
  );
  env.append.mockImplementation(arrive);
  there = [];
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("shows the file first, then sends it once and deletes it from the phone", async () => {
  await press("Choose file");
  expect(host.textContent).toContain("Add this file?");
  expect(host.textContent).toContain("bill.pdf");
  expect(env.append).not.toHaveBeenCalled();
  await press("Add receipt");
  expect(env.append).toHaveBeenCalledOnce();
  expect(env.append).toHaveBeenCalledWith(scope, expect.objectContaining({ name: "bill.pdf" }));
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Receipt added", detail: "bill.pdf" });
  expect(onAdded).toHaveBeenCalledOnce();
  expect(deleted).toHaveBeenCalled();
  expect(env.owner.state.file).toBeNull();
});

it("throws the file away without sending it", async () => {
  await press("Choose file");
  await press("Discard");
  expect(env.owner.state.file).toBeNull();
  expect(deleted).toHaveBeenCalledOnce();
  expect(env.append).not.toHaveBeenCalled();
  expect(all("Choose file")).toHaveLength(1);
});

it("finds the receipt after a lost answer and does not send it twice", async () => {
  env.append.mockImplementationOnce(async () => {
    await arrive();
    throw lost();
  });
  await press("Choose file");
  await press("Add receipt");
  expect(there).toHaveLength(1);
  expect(env.append).toHaveBeenCalledOnce();
  expect(onAdded).toHaveBeenCalledOnce();
});

it("does not send again when nobody knows it and the first try arrived all the same", async () => {
  env.append.mockImplementationOnce(async () => {
    await arrive();
    throw lost();
  });
  env.client.request.mockRejectedValueOnce(lost());
  await press("Choose file");
  await press("Add receipt");
  expect(host.textContent).toContain("Not sent. Check your connection.");
  expect(onAdded).not.toHaveBeenCalled();
  await press("Try again");
  expect(there).toHaveLength(1);
  expect(env.append).toHaveBeenCalledOnce();
  expect(onAdded).toHaveBeenCalledOnce();
});

it("looks first and then sends again when the first try did not arrive", async () => {
  env.append.mockRejectedValueOnce(lost());
  await press("Choose file");
  await press("Add receipt");
  const looks = env.client.request.mock.calls.length;
  await press("Try again");
  expect(env.client.request.mock.calls.length).toBeGreaterThan(looks);
  expect(env.append).toHaveBeenCalledTimes(2);
  expect(there).toHaveLength(1);
});

it("does not take an older receipt of the same size for the new one", async () => {
  there = [{ id: "old", fileName: "bill.pdf", size: 1200, uploadedBy: "me" }];
  await show(true, [{ id: "old" }]);
  env.append.mockRejectedValueOnce(lost());
  await press("Choose file");
  await press("Add receipt");
  expect(onAdded).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Not sent.");
});

it("keeps a file that was not sent when the sheet closes, but not one that was only looked at", async () => {
  await press("Choose file");
  await press("Close");
  expect(onClose).toHaveBeenCalledOnce();
  expect(env.owner.state.file).toBeNull();
  env.append.mockRejectedValueOnce(lost());
  await press("Choose file");
  await press("Add receipt");
  await press("Close");
  expect(env.owner.state.file).not.toBeNull();
});

it("says that the camera is off, and opens the settings", async () => {
  env.camera.mockRejectedValueOnce(new Error("Camera disabled in system settings. Choose attachment or enable Camera there."));
  await press("Take photo");
  const message = env.say.mock.lastCall?.[0];
  expect(message).toMatchObject({ kind: "failed", title: "The camera is off for this app" });
  message.action.onPress();
  expect(env.openSettings).toHaveBeenCalledOnce();
});

it("says nothing when another company is open meanwhile", async () => {
  env.choose.mockRejectedValueOnce(new Error("Capture destination changed."));
  await press("Choose file");
  expect(env.say).not.toHaveBeenCalled();
});

it("says a wrong file type in simple words", async () => {
  env.choose.mockRejectedValueOnce(new Error("Unsupported image/file. Choose JPEG, PNG, WebP, PDF, text or CSV."));
  await press("Choose file");
  expect(env.say).toHaveBeenCalledWith({
    kind: "refused", title: "Receipt not added", detail: "This file type does not work. Use a photo or a PDF.",
  });
});
