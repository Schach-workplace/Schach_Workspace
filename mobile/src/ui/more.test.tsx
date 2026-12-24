// @vitest-environment happy-dom
// C-UI-08: more shared parts: call line, numbers, fold card, file and video, check before sharing.
import { act, createElement, useState, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ImageProps } from "expo-image";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CallLine } from "./CallLine";
import { copyText } from "./copyText";
import { FactRow } from "./FactRow";
import { FileView, fileLook } from "./FileView";
import { FoldCard } from "./FoldCard";
import { icons } from "./icons";
import type { AppMessage } from "./Message";
import { MicLevel } from "./MicLevel";
import { ShareCheckSheet } from "./ShareCheckSheet";
import { Stepper } from "./Stepper";
import { VideoPlayer } from "./VideoPlayer";

const phone = vi.hoisted(() => ({
  image: undefined as unknown,
  videoStatus: "readyToPlay",
  videoSource: undefined as unknown,
  play: vi.fn(),
  copy: vi.fn(async (_text: string) => true),
}));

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
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("expo-image", () => ({
  Image: (props: ImageProps) => {
    phone.image = props;
    return createElement("img", { "aria-label": props.accessibilityLabel });
  },
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      isScreenReaderEnabled: async () => false,
      announceForAccessibility: () => {},
    },
  };
});
vi.mock("expo", () => ({
  isRunningInExpoGo: () => false,
  useEvent: () => ({ status: phone.videoStatus }),
}));
vi.mock("expo-video", () => ({
  useVideoPlayer: (source: unknown, setup: (player: { play: () => void }) => void) => {
    phone.videoSource = source;
    const [player] = useState(() => {
      const made = { play: phone.play, status: "loading" };
      setup(made);
      return made;
    });
    return player;
  },
  VideoView: ({ accessibilityLabel }: { accessibilityLabel: string }) =>
    createElement("video", { "aria-label": accessibilityLabel }),
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: phone.copy }));

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(phone, { image: undefined, videoStatus: "readyToPlay", videoSource: undefined });
  phone.play.mockClear();
  phone.copy.mockReset().mockResolvedValue(true);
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
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });

describe("CallLine", () => {
  it("is one button that says the action and the call", async () => {
    const onAction = vi.fn();
    await show(
      <CallLine
        icon={icons.meetings}
        title="Podium drawings review"
        text="You are still in this meeting"
        actionLabel="Return"
        onAction={onAction}
      />,
    );
    const line = find("Return, Podium drawings review, You are still in this meeting");
    expect(line?.getAttribute("role")).toBe("button");
    expect(line?.className).not.toMatch(/\br-height-/);
    await act(async () => line?.click());
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});

describe("Stepper", () => {
  function Hours({ onChange, start = 3 }: { onChange?: (value: number) => void; start?: number }) {
    const [value, setValue] = useState(start);
    return (
      <Stepper
        label="working hours"
        lessLabel="Less time"
        moreLabel="More time"
        value={value}
        min={1}
        max={8}
        presets={[
          { label: "2 h", value: 2 },
          { label: "8 h", value: 8 },
        ]}
        onChange={(next) => {
          setValue(next);
          onChange?.(next);
        }}
      />
    );
  }

  it("counts up and down and says the number with its unit", async () => {
    await show(<Hours />);
    await press("More time");
    expect(find("4 working hours")?.getAttribute("aria-live")).toBe("polite");
    await press("Less time");
    await press("Less time");
    expect(find("2 working hours")).not.toBeNull();
    expect(find("2 h")?.getAttribute("aria-checked")).toBe("true");
  });

  it("takes a ready value, and at the end says why nothing changes", async () => {
    const onChange = vi.fn();
    await show(<Hours onChange={onChange} />);
    await press("8 h");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(8);
    await press("More time");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("8 is the largest number here.");
    await press("Less time");
    expect(host.textContent).not.toContain("8 is the largest number here.");
  });

  it("does not collect rounding errors", async () => {
    const onChange = vi.fn();
    await show(<Stepper label="hours" value={0.2} step={0.1} onChange={onChange} />);
    await press("More, hours");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(0.3);
  });
});

describe("FoldCard", () => {
  it("says open or closed and shows its content only when it is open", async () => {
    const onToggle = vi.fn();
    const card = (open: boolean) => (
      <FoldCard title="More details" summary="1 of 14 filled" open={open} onToggle={onToggle}>
        <p>Tags</p>
      </FoldCard>
    );
    await show(card(false));
    const head = () => find("More details, 1 of 14 filled");
    expect(head()?.getAttribute("aria-expanded")).toBe("false");
    expect(host.textContent).not.toContain("Tags");
    await act(async () => head()?.click());
    expect(onToggle).toHaveBeenCalledTimes(1);
    await show(card(true));
    expect(head()?.getAttribute("aria-expanded")).toBe("true");
    expect(host.textContent).toContain("Tags");
  });
});

describe("FactRow", () => {
  it("reads the fact as one sentence, and the word at the right acts", async () => {
    const onPress = vi.fn();
    await show(<FactRow icon={icons.vendor} label="Vendor" value="Sample Safety Academy" action="Change" onPress={onPress} />);
    expect(find("Vendor, Sample Safety Academy")).not.toBeNull();
    await press("Change, Vendor");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("has no button without an action", async () => {
    await show(<FactRow icon={icons.vendor} label="Vendor" value="Sample Safety Academy" />);
    expect(host.querySelector('[role="button"]')).toBeNull();
  });
});

describe("FileView", () => {
  const photo = { name: "receipt.jpg", mimeType: "image/jpeg", uri: "https://files.example/receipt" };
  const image = () => phone.image as ImageProps;

  it("only takes what it can really show", () => {
    expect(fileLook(photo)).toBe("photo");
    expect(fileLook({ name: "notes.txt", mimeType: "text/plain", text: "Hello" })).toBe("text");
    expect(fileLook({ name: "plan.pdf", mimeType: "application/pdf", uri: "https://files.example/plan" })).toBe("other");
    expect(fileLook({ name: "photo.heic", mimeType: "image/heic", uri: "https://files.example/heic" })).toBe("other");
    expect(fileLook({ name: "receipt.jpg", uri: "https://files.example/receipt" })).toBe("other");
  });

  it("shows a photo with a spoken name", async () => {
    await show(<FileView file={photo} />);
    expect(find("Photo, receipt.jpg")).not.toBeNull();
    expect(find("Loading photo")).not.toBeNull();
    expect(image().cachePolicy).toBe("memory"); // never stored on the phone
    await act(async () =>
      image().onLoad?.({ source: { width: 300, height: 400, url: photo.uri } } as never),
    );
    expect(find("Loading photo")).toBeNull();
  });

  it("says that a photo did not load and tries again", async () => {
    await show(<FileView file={photo} />);
    await act(async () => image().onError?.({ error: "404" }));
    expect(host.textContent).toContain("The photo did not load.");
    await press("Try again");
    expect(find("Photo, receipt.jpg")).not.toBeNull();
  });

  it("shows the words of a text file", async () => {
    await show(<FileView file={{ name: "notes.txt", mimeType: "text/plain", text: "Slab 4 is ready." }} />);
    expect(host.textContent).toBe("Slab 4 is ready.");
  });

  it("is honest about a file it cannot show, and offers the other ways", async () => {
    const onOpen = vi.fn();
    const onShare = vi.fn();
    await show(
      <FileView file={{ name: "plan.pdf", mimeType: "application/pdf", size: "1.2 MB" }} onOpen={onOpen} onShare={onShare} />,
    );
    expect(host.textContent).toContain("plan.pdf");
    expect(host.textContent).toContain("The app cannot show this kind of file. You can open it in another app.");
    await press("Open plan.pdf in another app");
    await press("Share plan.pdf");
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onShare).toHaveBeenCalledTimes(1);
  });
});

describe("VideoPlayer", () => {
  const uri = "https://files.example/recording";
  // The player module is loaded when the first video opens
  const ready = (label: string) => vi.waitFor(() => act(async () => expect(find(label)).not.toBeNull()));

  it("plays the video with its headers and a spoken name", async () => {
    await show(<VideoPlayer uri={uri} headers={{ Authorization: "test" }} name="Recording of the review" autoPlay />);
    await ready("Recording of the review");
    expect(phone.videoSource).toEqual({ uri, headers: { Authorization: "test" }, useCaching: false });
    expect(phone.play).toHaveBeenCalledTimes(1);
  });

  it("does not start by itself", async () => {
    await show(<VideoPlayer uri={uri} name="Recording of the review" />);
    await ready("Recording of the review");
    expect(phone.play).not.toHaveBeenCalled();
  });

  it("says that it did not play and tries again", async () => {
    phone.videoStatus = "error";
    await show(<VideoPlayer uri={uri} name="Recording of the review" />);
    await ready("Try again");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("The video did not play.");
    phone.videoStatus = "readyToPlay";
    await press("Try again");
    await ready("Recording of the review");
  });
});

describe("ShareCheckSheet", () => {
  const check = (props: Partial<Parameters<typeof ShareCheckSheet>[0]> = {}) => (
    <ShareCheckSheet open contents={["12 expenses", "Names of 4 people"]} onShare={() => {}} onClose={() => {}} {...props} />
  );

  it("shows what is in the file before it is shared", async () => {
    const onShare = vi.fn();
    const onClose = vi.fn();
    await show(check({ onShare, onClose }));
    expect(host.querySelector('[role="heading"]')?.textContent).toBe("Check what you share");
    expect(host.textContent).toContain("12 expenses");
    expect(host.textContent).toContain("Names of 4 people");
    expect(host.textContent).toContain("A copy leaves the app.");
    await press("Go back");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onShare).not.toHaveBeenCalled();
    await press("Share");
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it("shares once while the file is made, and says a failure", async () => {
    const onShare = vi.fn();
    await show(check({ onShare, busy: true }));
    await press("Making the file…");
    expect(onShare).not.toHaveBeenCalled();
    await show(check({ onShare, error: "Could not make the file. Try again." }));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Could not make the file. Try again.");
  });
});

describe("MicLevel", () => {
  const bars = () => host.querySelectorAll('[data-testid="mic-bar-on"]').length;

  it("says that it hears the person, and keeps saying it in a pause", async () => {
    await show(<MicLevel state="on" level={0} />);
    expect(host.textContent).toBe("Say something. We cannot hear you yet.");
    expect(bars()).toBe(0);
    await show(<MicLevel state="on" level={0.6} />);
    expect(host.textContent).toBe("We can hear you");
    expect(bars()).toBe(3);
    await show(<MicLevel state="on" level={0} />);
    expect(host.textContent).toBe("We can hear you");
    expect(bars()).toBe(0);
  });

  it("shows no level when nothing is measured", async () => {
    await show(<MicLevel state="off" level={0.9} />);
    expect(host.textContent).toBe("Others will not hear you");
    expect(bars()).toBe(0);
    await show(<MicLevel state="blocked" level={0.9} />);
    expect(host.textContent).toBe("The phone does not allow the microphone");
    await show(<MicLevel state="checking" level={0.9} />);
    expect(host.textContent).toBe("Checking the microphone");
  });
});

describe("copyText", () => {
  it("copies and says so", async () => {
    const say = vi.fn();
    expect(await copyText("https://meet.example/abc", "Link", say)).toBe(true);
    expect(phone.copy).toHaveBeenCalledExactlyOnceWith("https://meet.example/abc");
    expect(say).toHaveBeenCalledExactlyOnceWith({ kind: "done", title: "Link copied" });
  });

  it("never says copied when it was not, and tries again", async () => {
    phone.copy.mockRejectedValueOnce(new Error("no clipboard"));
    const say = vi.fn<(message: AppMessage) => void>();
    expect(await copyText("abc", "Link", say)).toBe(false);
    const failure = say.mock.calls[0]?.[0];
    expect(failure?.kind).toBe("failed");
    failure?.action?.onPress();
    await vi.waitFor(() => expect(say).toHaveBeenLastCalledWith({ kind: "done", title: "Link copied" }));
  });
});
