// @vitest-environment happy-dom
// C-TASK-11: one file in the end, also after a lost answer, and clear sentences for wrong files.
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CaptureOwner, type PreviewFile } from "../../captureOwner";
import { TaskFiles } from "./TaskFiles";
import type { TaskFile, TaskWorkspace } from "./types";
import { fileProblem, useTaskFiles, type TaskFilesControl } from "./useTaskFiles";

const env = vi.hoisted(() => ({
  client: { generation: 1, endpoint: "https://x.test", request: vi.fn() },
  owner: null as unknown,
  append: vi.fn(),
  camera: vi.fn(),
  choose: vi.fn(),
  say: vi.fn(),
  openSettings: vi.fn(),
}));
vi.mock("../../client", () => ({ client: env.client }));
vi.mock("../../capture", () => ({
  captureOwner: () => env.owner,
  appendCapture: env.append,
  captureImage: env.camera,
  chooseCapture: env.choose,
}));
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

const pdf: PreviewFile = { uri: "file:///a.pdf", name: "a.pdf", mime: "application/pdf", size: 1200, delete: () => {} };
const w = { company: "c", session: { user: { id: "me" } } } as unknown as TaskWorkspace;
const lost = () => Object.assign(new Error("Network request failed"), { status: 0 });
let there: TaskFile[];
let control: TaskFilesControl;
let root: Root;
let host: HTMLElement;
const onSent = vi.fn(async () => {});
const onOpen = vi.fn();
const arrive = async () => {
  there.push({ id: "n" + there.length, fileName: "a.pdf", size: 1200, uploadedBy: "me" });
};

function Probe({ allowed, tell }: { allowed: boolean; tell: (value: TaskFilesControl) => void }) {
  const files = useTaskFiles(w, { id: "t", attachments: [] }, { allowed, onSent });
  useEffect(() => void tell(files));
  return (
    <TaskFiles
      title="Files" files={there} nameOf={() => "Dev"} zone="Asia/Kolkata" now={new Date()}
      upload={files} onOpen={onOpen}
    />
  );
}
const show = (allowed = true) =>
  act(async () => root.render(<Probe allowed={allowed} tell={(value) => (control = value)} />));
const rows = () => host.querySelectorAll('[data-testid="task-file"]').length;
const press = (label: string) =>
  act(async () => {
    const button = [...host.querySelectorAll<HTMLElement>("[aria-label]")]
      .filter((one) => one.getAttribute("aria-label")?.startsWith(label)).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.resetAllMocks();
  env.client.generation = 1;
  env.client.request.mockImplementation(async () => ({ task: { id: "t", attachments: [...there] } }));
  const owner = new CaptureOwner({
    serverOrigin: "https://x.test", companyId: "c", userId: "me", targetKind: "task", targetId: "t",
  });
  env.owner = owner;
  env.choose.mockImplementation(async () => owner.select({ ...pdf }));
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

it("shows the file before it is sent, then sends it once", async () => {
  await act(async () => control.add("files"));
  expect(host.textContent).toContain("Send this file?");
  expect(env.append).not.toHaveBeenCalled();
  await press("Send");
  expect(env.append).toHaveBeenCalledOnce();
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "File added", detail: "a.pdf" });
  expect(onSent).toHaveBeenCalledOnce();
  expect(control.phase).toBe("none");
});

it("finds the file after a lost answer", async () => {
  env.append.mockImplementationOnce(async () => {
    await arrive();
    throw lost();
  });
  await act(async () => control.add("files"));
  await act(async () => control.send());
  expect(there).toHaveLength(1);
  expect(control.phase).toBe("none");
});

it("keeps a file that was not sent, looks first and then sends it again", async () => {
  env.append.mockRejectedValueOnce(lost());
  await act(async () => control.add("files"));
  await act(async () => control.send());
  expect(control.phase).toBe("notSent");
  expect(host.textContent).toContain("Not sent. Check your connection.");
  await press("Try again");
  expect(there).toHaveLength(1);
  expect(env.append).toHaveBeenCalledTimes(2);
  expect(control.phase).toBe("none");
});

it("does not send again when the first try arrived all the same", async () => {
  env.append.mockImplementationOnce(async () => {
    await arrive();
    throw lost();
  });
  env.client.request.mockRejectedValueOnce(lost());
  await act(async () => control.add("files"));
  await act(async () => control.send());
  expect(control.phase).toBe("notSent");
  await act(async () => control.send());
  expect(there).toHaveLength(1);
  expect(env.append).toHaveBeenCalledOnce();
});

it("opens the settings when the camera is off", async () => {
  env.camera.mockRejectedValueOnce(new Error("Camera permission denied. Open settings."));
  await act(async () => control.add("camera"));
  expect(host.textContent).toContain("The camera is off for this app");
  await press("Open Settings");
  expect(env.openSettings).toHaveBeenCalledOnce();
  expect(control.cameraOff).toBe(false);
});

it("does nothing without the right", async () => {
  await show(false);
  await act(async () => control.add("files"));
  expect(env.choose).not.toHaveBeenCalled();
});

describe("the list", () => {
  const files = (count: number) =>
    Array.from({ length: count }, (_, at) => ({ id: String(at), fileName: `${at}.pdf`, size: 1024, uploadedBy: "dev" }));
  it("is not there without files", () => {
    expect(host.textContent).toBe("");
  });
  it("shows three files, then all of them", async () => {
    there = files(5);
    await show();
    expect(rows()).toBe(3);
    await press("Show all 5 files");
    expect(rows()).toBe(5);
  });
  it("opens a file", async () => {
    there = files(1);
    await show();
    await press("0.pdf");
    expect(onOpen).toHaveBeenCalledWith(there[0]);
  });
});

it.each([
  ["Unsupported image/file. Choose JPEG, PNG, WebP, PDF, text or CSV.", "This file type does not work. Use a photo or a PDF."],
  ["Upload a valid PDF, PNG, JPEG, WebP, plain-text or CSV file (maximum 10 MiB).", "This file type does not work. Use a photo or a PDF."],
  ["Choose a nonempty file up to 10 MiB.", "The file is larger than 10 MB. Or it is empty."],
])("says it in simple words: %s", (said, words) => {
  expect(fileProblem(new Error(said)).message).toEqual({ kind: "refused", title: "File not added", detail: words });
});
