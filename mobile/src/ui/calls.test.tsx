// @vitest-environment happy-dom
// C-UI-07: call parts: state word, spoken action, the queue of notices, a notice does not move the video.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Platform, Text, View } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CallControl } from "./CallControl";
import { CallNotice, noticeQueue, type CallNoticeData } from "./CallNotice";
import { CallRow, callRowScrolls } from "./CallRow";
import { CallerCard } from "./CallerCard";
import { EndCall } from "./EndCall";
import { VideoTile } from "./VideoTile";
import { icons } from "./icons";

const phone = vi.hoisted(() => ({ width: 390, fontScale: 1 }));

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
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    useWindowDimensions: () => ({ width: phone.width, height: 844, scale: 2, fontScale: phone.fontScale }),
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => undefined,
      getRecommendedTimeoutMillis: async (time: number) => time * 2,
    },
  };
});

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  phone.width = 390;
  phone.fontScale = 1;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (element: ReactElement) => act(async () => root.render(element));
const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));

function find(selector: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`Nothing matches ${selector} in ${host.innerHTML}`);
  return found;
}
const byLabel = (label: string) => find(`[aria-label="${label}"]`);
const press = (label: string) => act(async () => byLabel(label).click());
const iconNames = (from: ParentNode = host) =>
  [...from.querySelectorAll("[data-icon]")].map((icon) => icon.getAttribute("data-icon"));

describe("CallControl and EndCall", () => {
  it("shows the state as a word and says what a tap does", async () => {
    const onPress = vi.fn();
    await show(
      <CallControl icon={icons.micOff} label="Mic off" spokenLabel="Turn microphone on" off onPress={onPress} />,
    );
    const control = byLabel("Mic off. Turn microphone on");
    expect(control.getAttribute("role")).toBe("button");
    expect(control.textContent).toBe("Mic off");
    expect(iconNames(control)).toEqual(["micOff"]);
    await press("Mic off. Turn microphone on");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("does nothing while it waits, and says so", async () => {
    const onPress = vi.fn();
    await show(<CallControl icon={icons.present} label="Present" busy onPress={onPress} />);
    expect(byLabel("Present").getAttribute("aria-busy")).toBe("true");
    await press("Present");
    expect(onPress).not.toHaveBeenCalled();
  });

  it("names the red button after what it does", async () => {
    const onPress = vi.fn();
    await show(<EndCall onPress={onPress} />);
    expect(byLabel("End call").textContent).toBe("End");
    await show(<EndCall group onPress={onPress} />);
    expect(byLabel("Leave meeting").textContent).toBe("Leave");
    await show(<EndCall ringing onPress={onPress} />);
    expect(byLabel("Cancel call").textContent).toBe("Cancel");
    await press("Cancel call");
    await press("Cancel call"); // a double tap
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe("CallRow", () => {
  const row = (
    <CallRow>
      <CallControl icon={icons.micOn} label="Mic on" onPress={() => undefined} />
      <CallControl icon={icons.cameraOff} label="Video off" off onPress={() => undefined} />
      {null}
      <CallControl icon={icons.present} label="Present" onPress={() => undefined} />
      <CallControl icon={icons.sound} label="Sound" onPress={() => undefined} />
      <CallControl icon={icons.moreActions} label="More" onPress={() => undefined} />
      <EndCall onPress={() => undefined} />
    </CallRow>
  );
  const spoken = () => [...host.querySelectorAll('[role="button"]')].map((one) => one.getAttribute("aria-label"));
  const all = ["Mic on", "Video off", "Present", "Sound", "More", "End call"];

  it("fits six controls on a small phone and scrolls when a word would break", () => {
    expect(callRowScrolls(390, 6, 1)).toBe(false);
    expect(callRowScrolls(360, 6, 1)).toBe(false);
    expect(callRowScrolls(390, 6, 2)).toBe(true);
    expect(callRowScrolls(390, 3, 2)).toBe(false);
    expect(callRowScrolls(390, 0, 2)).toBe(false);
  });

  it("keeps every control and the red one last", async () => {
    await show(row);
    expect(spoken()).toEqual(all);
    expect(host.querySelector('[class*="r-overflowX-"]')).toBeNull();
  });

  it("scrolls with 200% text, but the red one stays in view", async () => {
    phone.fontScale = 2;
    await show(row);
    expect(spoken()).toEqual(all);
    const scroller = find('[class*="r-overflowX-"]');
    expect(scroller.textContent).toContain("Video off");
    expect(scroller.contains(byLabel("End call"))).toBe(false);
  });
});

describe("CallNotice", () => {
  const notice = (id: string, more: Partial<CallNoticeData> = {}): CallNoticeData => ({
    id,
    icon: icons.info,
    text: `About ${id}`,
    ...more,
  });
  const weak = notice("weak", { text: "Weak network. Connecting again…", stays: true, busy: true });
  const place = () => find('[data-testid="call-notice"]');

  it("puts the newest first and leaves out what had its time", () => {
    const queue = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(noticeQueue(queue, []).map(({ id }) => id)).toEqual(["c", "b", "a"]);
    expect(noticeQueue(queue, ["c", "a"]).map(({ id }) => id)).toEqual(["b"]);
    expect(noticeQueue(queue, ["a", "b", "c"])).toEqual([]);
    expect(queue.map(({ id }) => id)).toEqual(["a", "b", "c"]); // the list of the caller is not turned round
  });

  it("shows one at a time, each for 5 seconds", async () => {
    await show(<CallNotice notices={[notice("mic"), notice("guests")]} />);
    expect(place().getAttribute("aria-live")).toBe("polite");
    expect(place().textContent).toBe("About guests");
    await wait(4999);
    expect(place().textContent).toBe("About guests");
    await wait(1);
    expect(place().textContent).toBe("About mic");
    await wait(5000);
    expect(place().textContent).toBe("");
  });

  it("stays longer on Android when the person asked for more time in the settings of the phone", async () => {
    const system = Platform.OS;
    Platform.OS = "android";
    try {
      await show(<CallNotice notices={[notice("mic")]} />);
      await wait(9999);
      expect(place().textContent).toBe("About mic");
      await wait(1);
      expect(place().textContent).toBe("");
    } finally {
      Platform.OS = system;
    }
  });

  it("does not start the 5 seconds again when the call screen draws again", async () => {
    await show(<CallNotice notices={[notice("mic")]} />);
    await wait(3000);
    await show(<CallNotice notices={[notice("mic")]} />);
    await wait(2000);
    expect(place().textContent).toBe("");
  });

  it("keeps the weak network as long as it lasts, also after a newer notice", async () => {
    await show(<CallNotice notices={[weak]} />);
    await wait(60_000);
    expect(place().textContent).toBe(weak.text);
    await show(<CallNotice notices={[weak, notice("mic")]} />);
    expect(place().textContent).toBe("About mic");
    await wait(5000);
    expect(place().textContent).toBe(weak.text);
    await show(<CallNotice notices={[notice("mic")]} />);
    expect(place().textContent).toBe("");
  });

  it("tells a thing again when it happens again", async () => {
    await show(<CallNotice notices={[notice("mic")]} />);
    await wait(5000);
    await show(<CallNotice notices={[]} />);
    await show(<CallNotice notices={[notice("mic")]} />);
    expect(place().textContent).toBe("About mic");
  });

  it("offers its action", async () => {
    const onPress = vi.fn();
    await show(<CallNotice notices={[notice("mic", { action: { label: "Turn on", onPress } })]} />);
    const action = find('[role="button"]');
    expect(action.textContent).toBe("Turn on");
    await act(async () => action.click());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("floats over the video and never moves it", async () => {
    const stage = (notices: CallNoticeData[]) => (
      <View testID="stage">
        <View testID="video" style={{ flex: 1 }} />
        <CallNotice notices={notices} />
      </View>
    );
    await show(stage([]));
    const video = find('[data-testid="video"]');
    const before = { className: video.className, style: video.style.cssText, beside: video.parentElement?.childElementCount };
    await show(stage([weak]));
    expect(find('[data-testid="video"]')).toBe(video);
    expect({ className: video.className, style: video.style.cssText, beside: video.parentElement?.childElementCount }).toEqual(before);
    expect(place().className).toContain("r-position-u8s1d"); // position: absolute
  });

  it("stands higher with large text, above the larger name", async () => {
    await show(<CallNotice notices={[weak]} />);
    const normal = parseFloat(place().style.bottom);
    phone.fontScale = 2;
    await show(<CallNotice notices={[weak]} />);
    expect(parseFloat(place().style.bottom)).toBeGreaterThan(normal);
  });
});

describe("VideoTile", () => {
  const dev = { id: "1", name: "Dev Kulkarni" };

  it("shows initials when the camera is off and the crossed microphone when muted", async () => {
    const onPress = vi.fn();
    await show(<VideoTile person={dev} muted onPress={onPress} />);
    const tile = byLabel("Dev Kulkarni, mic off, camera off. Open options");
    expect(tile.textContent).toContain("DK");
    expect(iconNames(tile)).toEqual(["micOff"]);
    await press("Dev Kulkarni, mic off, camera off. Open options");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("shows the given video without initials", async () => {
    await show(<VideoTile person={dev} video={<Text>live</Text>} onPress={() => undefined} />);
    const tile = byLabel("Dev Kulkarni, mic on, camera on. Open options");
    expect(tile.textContent).toBe("liveDev");
    expect(iconNames(tile)).toEqual(["micOn"]);
  });

  it("says who speaks, not only with the white edge", async () => {
    await show(<VideoTile person={dev} speaking onPress={() => undefined} />);
    const tile = byLabel("Dev Kulkarni, speaking, mic on, camera off. Open options");
    expect(tile.textContent).toContain("Dev, speaking");
    expect(iconNames(tile)).toEqual(["speaking"]);
  });

  it("does not say speaking for a person who is muted", async () => {
    await show(<VideoTile person={dev} speaking muted onPress={() => undefined} />);
    expect(byLabel("Dev Kulkarni, mic off, camera off. Open options").textContent).not.toContain("speaking");
  });

  it("says pinned, ringing and weak network as words", async () => {
    await show(<VideoTile person={dev} pinned weakNetwork />);
    expect(byLabel("Dev Kulkarni, mic on, camera off, pinned, weak network").textContent).toContain(
      "Dev, pinned, weak network",
    );
    await show(<VideoTile person={dev} ringing />);
    expect(byLabel("Dev Kulkarni, ringing").textContent).toContain("Dev, ringing");
    expect(iconNames()).toEqual([]);
  });

  it("calls my own tile You and turns the camera on or off", async () => {
    await show(<VideoTile person={dev} you tileSize="own" onPress={() => undefined} />);
    expect(byLabel("You, mic on, camera off. Turn your camera on or off").textContent).toContain("You");
  });
});

describe("CallerCard", () => {
  const aditi = { id: "2", name: "Aditi Rao" };

  it("says who is called and that it rings", async () => {
    await show(<CallerCard person={aditi} state="Ringing" detail="Voice call" icon={icons.call} />);
    expect(host.textContent).toContain("Voice call");
    expect(find('[role="heading"]').textContent).toBe("Aditi Rao");
    expect(find('[aria-live="polite"]').textContent).toBe("Ringing");
  });

  it("says who calls, a group with a building", async () => {
    await show(
      <CallerCard
        kind="incoming"
        group
        person={{ id: "3", name: "Phoenix Tower, Package A" }}
        state="Ananya started a group video call"
        icon={icons.cameraOn}
      />,
    );
    expect(find('[role="heading"]').textContent).toBe("Phoenix Tower, Package A");
    expect(find('[aria-live="polite"]').textContent).toBe("Ananya started a group video call");
    expect(iconNames()).toEqual(["place", "cameraOn"]);
  });

  it("says how the call ended and what to do next", async () => {
    await show(
      <CallerCard
        kind="ended"
        problem
        person={aditi}
        state="Aditi did not answer"
        detail="Try again later, or send a message."
        icon={icons.missedCall}
      />,
    );
    expect(find('[role="heading"]').textContent).toBe("Aditi did not answer");
    expect(host.textContent).toContain("Try again later, or send a message.");
    expect(iconNames()).toEqual(["missedCall"]);
  });
});
