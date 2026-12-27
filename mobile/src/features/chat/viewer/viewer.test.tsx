// @vitest-environment happy-dom
// C-CHAT-13: a PDF has the button Open; a file that is gone says so and has no Save. No copy stays on the phone.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "../../shell/workspaceTypes";
import { FileScreen } from "./FileScreen";
import { PhotoScreen } from "./PhotoScreen";

const env = vi.hoisted(() => ({
  client: { generation: 1, endpoint: "https://s.example", token: "secret" },
  files: new Set<string>(),
  download: vi.fn(),
  canPreview: vi.fn(async () => true),
  preview: vi.fn(async (_uri: string, _options: object) => {}),
  pick: vi.fn(),
  written: vi.fn(async () => {}),
  say: vi.fn(),
  size: 1,
  closed: vi.fn(),
}));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (fn: () => void) => useEffect(fn, [fn]) };
});
vi.mock("../../../client", () => ({ client: env.client }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "id" }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("../../../ui/VideoPlayer", () => ({
  VideoPlayer: ({ uri, name }: { uri: string; name: string }) => createElement("video", { src: uri, "aria-label": name }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("expo-file-system", () => {
  type Place = string | { uri: string };
  const at = (place: Place) => (typeof place === "string" ? place : place.uri);
  class File {
    static downloadFileAsync = env.download;
    uri: string;
    constructor(folder: Place, name: string) {
      this.uri = `${at(folder)}/${name}`;
    }
    get exists() {
      return env.files.has(this.uri);
    }
    delete() {
      env.files.delete(this.uri);
    }
    canPreview = env.canPreview;
    preview = (options: object) => env.preview(this.uri, options);
    size = env.size;
    open = () => ({ readBytes: async (length: number) => new Uint8Array(length), close: env.closed });
    bytes = async () => new Uint8Array([1]);
    write = env.written;
  }
  class Directory {
    static pickDirectoryAsync = env.pick;
    uri: string;
    constructor(folder: Place, name: string) {
      this.uri = `${at(folder)}/${name}`;
    }
    get exists() {
      return [...env.files].some((file) => file.startsWith(this.uri));
    }
    create() {}
    delete() {
      for (const file of [...env.files]) if (file.startsWith(this.uri)) env.files.delete(file);
    }
  }
  return { Paths: { cache: "cache:" }, File, Directory, FileMode: { ReadOnly: "r", WriteOnly: "w" } };
});

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.files.clear();
  env.client.generation = 1;
  env.say.mockClear();
  env.preview.mockClear();
  env.written.mockClear();
  env.canPreview.mockReset().mockResolvedValue(true);
  env.download.mockReset().mockImplementation(async (_url: string, target: { uri: string }) => {
    env.files.add(target.uri);
    return target;
  });
  const createFile = vi.fn((name: string) => ({ exists: true, delete() {}, write: env.written, name }));
  env.pick.mockReset().mockResolvedValue({ list: () => [], createFile });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const show = (element: ReactElement) => act(async () => root.render(element));
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
async function press(label: string) {
  const found = find(label);
  if (!found) throw new Error(`Nothing is called ${label} in ${host.innerHTML}`);
  await act(async () => found.click());
}
const titles = () => env.say.mock.calls.map(([message]) => message.title);

const message = (over: Partial<Message> = {}): Message => ({
  id: "m",
  conversationId: "room",
  body: "Beam layout.pdf",
  sequence: 1,
  revision: 1,
  removed: false,
  senderId: "p",
  mediaIds: ["f"],
  replyToId: "",
  createdAt: new Date().toISOString(),
  ...over,
});
const page = { company: "c", conversation: "room", onBack: () => {} };

describe("FileScreen", () => {
  it("opens a PDF in the viewer of the phone and deletes the copy when the page closes", async () => {
    await show(<FileScreen {...page} message={message()} mediaId="f" />);
    expect(host.textContent).toContain("PDF");
    await press("Open Beam layout.pdf");
    expect(env.download.mock.calls[0][0]).toBe("https://s.example/api/companies/c/conversations/room/media/f/download");
    expect(env.preview).toHaveBeenCalledWith("cache:/chat-open/Beam layout.pdf", {
      title: "Beam layout.pdf",
      mimeType: "application/pdf",
    });
    expect(env.files.size).toBe(1);
    await show(<></>);
    expect(env.files.size).toBe(0);
  });

  it("says so when no app of the phone can show the file", async () => {
    env.canPreview.mockResolvedValue(false);
    await show(<FileScreen {...page} message={message()} mediaId="f" />);
    await press("Open Beam layout.pdf");
    expect(titles()).toEqual(["No app on this phone opens this file"]);
    expect(env.files.size).toBe(0);
  });

  it("says that a file is gone, without Open and Save", async () => {
    await show(<FileScreen {...page} message={message({ unavailableMediaIds: ["f"] })} mediaId="f" onReply={() => {}} />);
    expect(host.textContent).toContain("File is no longer available");
    expect(find("Open Beam layout.pdf")).toBeNull();
    expect(find("Save")).toBeNull();
    expect(find("Reply")).toBeTruthy();
  });

  it("learns from the server that the file is gone", async () => {
    env.download.mockRejectedValue(new Error("Unable to download a file: response has status: 410"));
    await show(<FileScreen {...page} message={message()} mediaId="f" />);
    await press("Open Beam layout.pdf");
    expect(host.textContent).toContain("File is no longer available");
    expect(find("Save")).toBeNull();
  });

  it("saves the original into the chosen folder and leaves no other copy", async () => {
    await show(<FileScreen {...page} message={message()} mediaId="f" />);
    await press("Save");
    expect(env.written).toHaveBeenCalledTimes(1);
    expect(titles()).toEqual(["Saved"]);
    expect(env.files.size).toBe(0);
  });

  it("copies a large file in parts, never as a whole", async () => {
    env.size = 20 << 20;
    env.closed.mockClear();
    const parts: number[] = [];
    const target = { writeBytes: async (part: Uint8Array) => void parts.push(part.length), close: env.closed };
    env.pick.mockResolvedValue({ list: () => [], createFile: () => ({ exists: true, delete() {}, write: env.written, open: () => target }) });
    try {
      await show(<FileScreen {...page} message={message()} mediaId="f" />);
      await press("Save");
    } finally {
      env.size = 1;
    }
    expect(parts).toEqual([8 << 20, 8 << 20, 4 << 20]);
    expect(env.written).not.toHaveBeenCalled();
    expect(env.closed).toHaveBeenCalledTimes(2);
    expect(titles()).toEqual(["Saved"]);
  });

  it("stays quiet when no folder was chosen, and offers Try again after a failure", async () => {
    env.pick.mockRejectedValueOnce(new Error("The file picker was cancelled by the user"));
    await show(<FileScreen {...page} message={message()} mediaId="f" />);
    await press("Save");
    expect(env.say).not.toHaveBeenCalled();
    env.download.mockRejectedValue(new Error("Network request failed"));
    // A second tap right after the first counts as a double tap
    await act(async () => new Promise((done) => setTimeout(done, 450)));
    await press("Save");
    expect(env.say).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "failed", title: "Not saved", action: expect.objectContaining({ label: "Try again" }) }),
    );
  });

  it("tells the result also when the chat was closed while the person chose a folder", async () => {
    let choose = (_folder: unknown) => {};
    env.pick.mockReturnValue(new Promise((done) => (choose = done)));
    await show(<FileScreen {...page} message={message()} mediaId="f" />);
    await press("Save");
    await show(<></>);
    await act(async () => choose({ list: () => [], createFile: () => ({ exists: true, write: env.written }) }));
    expect(env.written).toHaveBeenCalledTimes(1);
    expect(env.say).not.toHaveBeenCalled();
    await show(<FileScreen {...page} message={message()} mediaId="f" />);
    expect(titles()).toEqual(["Saved"]);
  });

  it("shows no button that this person may not use", async () => {
    await show(<FileScreen {...page} message={message()} mediaId="f" />);
    expect(find("Reply")).toBeNull();
    expect(find("Forward")).toBeNull();
  });
});

describe("PhotoScreen", () => {
  const photos = message({
    body: "",
    mediaIds: ["a", "b", "v"],
    images: [
      { id: "a", fileName: "a.jpg" },
      { id: "b", fileName: "b.jpg" },
    ],
    recordings: [{ id: "v", fileName: "v.mp4", kind: "video" }],
  });

  it("zooms with a tap and goes to the other photos and the video of the message", async () => {
    await show(<PhotoScreen {...page} message={photos} mediaId="a" name="Priya" />);
    expect(host.textContent).toContain("1 of 3");
    expect(find("Previous photo")).toBeNull();
    await press("Photo. Tap to zoom");
    expect(find("Photo. Tap to make it smaller")).toBeTruthy();
    await press("Next photo");
    expect(host.textContent).toContain("2 of 3");
    expect(find("Photo. Tap to zoom")).toBeTruthy();
    // A second tap right after the first counts as a double tap
    await act(async () => new Promise((done) => setTimeout(done, 450)));
    await press("Next photo");
    expect(find("Video from Priya")?.getAttribute("src")).toContain("/media/v/preview");
    expect(find("Next photo")).toBeNull();
  });

  it("offers Try again when the photo did not load, and no Save when it is gone", async () => {
    env.download.mockRejectedValue(new Error("Network request failed"));
    await show(<PhotoScreen {...page} message={photos} mediaId="a" name="Priya" />);
    expect(host.textContent).toContain("The photo did not load");
    expect(host.textContent).toContain("Try again");
    await show(
      <PhotoScreen key="gone" {...page} message={{ ...photos, unavailableMediaIds: ["a"] }} mediaId="a" name="Priya" />,
    );
    expect(host.textContent).toContain("File is no longer available");
    expect(find("Save")).toBeNull();
  });
});
