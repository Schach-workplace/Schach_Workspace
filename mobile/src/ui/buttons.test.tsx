// @vitest-environment happy-dom
// C-UI-01: buttons and choices: press, busy, double tap, spoken name, 200% text.
import { act, createElement, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionStrip, noteGoesAbove } from "./ActionStrip";
import { Button } from "./Button";
import { ChoiceSwitch } from "./ChoiceSwitch";
import { FilterChip } from "./FilterChip";
import { FloatingButton } from "./FloatingButton";
import { TextButton } from "./TextButton";
import { icons } from "./icons";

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

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10, 0) });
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

function byLabel(label: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
  return found;
}
const press = (label: string) => act(async () => byLabel(label).click());
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const iconNames = (from: ParentNode = host) =>
  [...from.querySelectorAll("[data-icon]")].map((icon) => icon.getAttribute("data-icon"));

// Text of 200% needs room: from the word up to the button no box may have a fixed height.
function expectRoomForLargeText(button: HTMLElement) {
  expect(button.className).toMatch(/\br-minHeight-/);
  for (const box of [button, ...button.querySelectorAll<HTMLElement>("div")]) {
    if (box.closest('[role="progressbar"]')) continue;
    expect(box.className).not.toMatch(/\br-(height|maxHeight)-/);
    expect(box.style.height).toBe("");
  }
}

describe("Button", () => {
  it("says its word and acts on a press", async () => {
    const onPress = vi.fn();
    await show(<Button label="Create task" kind="primary" icon={icons.check} onPress={onPress} />);
    const button = byLabel("Create task");
    expect(button.getAttribute("role")).toBe("button");
    expect(button.textContent).toBe("Create task");
    expect(iconNames(button)).toEqual(["check"]);
    await press("Create task");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("says more than the visible word when that is needed", async () => {
    await show(<Button label="Join" spokenLabel="Join Podium drawings review" onPress={() => {}} />);
    expect(byLabel("Join Podium drawings review").textContent).toBe("Join");
  });

  it("puts the arrow of a go on button after the word", async () => {
    await show(<Button label="Review now" icon={icons.next} iconAfter onPress={() => {}} />);
    const button = byLabel("Review now");
    expect(button.lastElementChild?.getAttribute("data-icon")).toBe("next");
  });

  it("sends once on a double tap, also when busy comes late", async () => {
    const onPress = vi.fn();
    await show(<Button label="Send" onPress={onPress} />);
    await act(async () => {
      byLabel("Send").click();
      byLabel("Send").click();
    });
    later(150);
    await press("Send");
    expect(onPress).toHaveBeenCalledTimes(1);
    later(1000);
    await press("Send");
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it("does nothing while it is busy, says so, and works again afterwards", async () => {
    const onPress = vi.fn();
    const button = (busy: boolean) => (
      <Button label="Save" spokenLabel="Save the task" busyLabel="Saving…" icon={icons.check} busy={busy} onPress={onPress} />
    );
    await show(button(true));
    expect(byLabel("Saving…").getAttribute("aria-busy")).toBe("true");
    expect(byLabel("Saving…").textContent).toBe("Saving…");
    expect(iconNames()).toEqual([]);
    await press("Saving…");
    expect(onPress).not.toHaveBeenCalled();
    await show(button(false));
    await press("Save the task");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("has room for text of 200%", async () => {
    await show(<Button label="Create task" icon={icons.check} onPress={() => {}} />);
    expectRoomForLargeText(byLabel("Create task"));
  });
});

describe("TextButton", () => {
  it("is a button with its own spoken name and acts once on a double tap", async () => {
    const onPress = vi.fn();
    await show(<TextButton label="Change" spokenLabel="Change status" onPress={onPress} />);
    const button = byLabel("Change status");
    expect(button.getAttribute("role")).toBe("button");
    expect(button.textContent).toBe("Change");
    await act(async () => {
      button.click();
      button.click();
    });
    expect(onPress).toHaveBeenCalledTimes(1);
    expectRoomForLargeText(button);
  });
});

describe("FloatingButton", () => {
  it("shows the quiet action first and the main one last, and opens a page only once", async () => {
    const onNew = vi.fn();
    const onJoin = vi.fn();
    await show(
      <FloatingButton
        main={{ label: "New meeting", icon: icons.newMeeting, onPress: onNew }}
        second={{ label: "Join with a link", icon: icons.guestLink, onPress: onJoin }}
      />,
    );
    const buttons = [...host.querySelectorAll<HTMLElement>('[role="button"]')];
    expect(buttons.map((button) => button.textContent)).toEqual(["Join with a link", "New meeting"]);
    await act(async () => {
      byLabel("New meeting").click();
      byLabel("New meeting").click();
    });
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(onJoin).not.toHaveBeenCalled();
    buttons.forEach(expectRoomForLargeText);
  });
});

describe("ActionStrip", () => {
  it("tells what is missing while the button stays a normal button", async () => {
    const onPress = vi.fn();
    await show(
      <ActionStrip note="Deadline is missing" noteIcon={icons.record}>
        <Button label="Create task" kind="primary" onPress={onPress} />
      </ActionStrip>,
    );
    const note = host.querySelector('[aria-live="polite"]');
    expect(note?.textContent).toBe("Deadline is missing");
    expect(byLabel("Create task").getAttribute("aria-disabled")).not.toBe("true");
    await press("Create task");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  // Found on the phone (25 December 2026): "No answer yet" was broken into "No ans wer yet"
  it("puts the note above two wide buttons, and leaves it beside one", () => {
    expect(noteGoesAbove(390, 292)).toBe(true);
    expect(noteGoesAbove(390, 170)).toBe(false);
    expect(noteGoesAbove(390, 170, 180)).toBe(true); // 200% text
    expect(noteGoesAbove(0, 292)).toBe(false); // not measured yet
  });

  it("holds the space of the home bar, but not above the tab bar", async () => {
    const strip = (aboveTabs: boolean) => (
      <ActionStrip aboveTabs={aboveTabs}>
        <Button label="Approve" onPress={() => {}} />
      </ActionStrip>
    );
    await show(strip(false));
    expect((host.firstElementChild as HTMLElement).style.paddingBottom).toBe("34px");
    await show(strip(true));
    expect((host.firstElementChild as HTMLElement).style.paddingBottom).not.toBe("34px");
  });
});

describe("ChoiceSwitch", () => {
  const options = [
    { value: "unread", label: "Unread 8" },
    { value: "all", label: "All" },
  ] as const;

  function Filter({ onChange }: { onChange: (value: string) => void }) {
    const [value, setValue] = useState<"unread" | "all">("unread");
    return (
      <ChoiceSwitch
        label="Show"
        options={options}
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
    );
  }

  it("is a named group in which exactly one part is chosen", async () => {
    const onChange = vi.fn();
    await show(<Filter onChange={onChange} />);
    expect(byLabel("Show").getAttribute("role")).toBe("radiogroup");
    const chosen = () =>
      [...host.querySelectorAll('[role="radio"][aria-checked="true"]')].map((part) => part.textContent);
    expect(chosen()).toEqual(["Unread 8"]);
    await press("Unread 8"); // already chosen
    expect(onChange).not.toHaveBeenCalled();
    await press("All");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("all");
    expect(chosen()).toEqual(["All"]);
    host.querySelectorAll<HTMLElement>('[role="radio"]').forEach(expectRoomForLargeText);
  });
});

describe("FilterChip", () => {
  it("says if it is on and shows a tick, so not only the colour tells it", async () => {
    const onPress = vi.fn();
    const chip = (on: boolean) => <FilterChip label="Late only" icon={icons.late} on={on} onPress={onPress} />;
    await show(chip(false));
    expect(byLabel("Late only").getAttribute("role")).toBe("checkbox");
    expect(byLabel("Late only").getAttribute("aria-checked")).toBe("false");
    expect(iconNames()).toEqual(["late"]);
    await press("Late only");
    expect(onPress).toHaveBeenCalledTimes(1);
    await show(chip(true));
    expect(byLabel("Late only").getAttribute("aria-checked")).toBe("true");
    expect(iconNames()).toEqual(["check"]);
    expectRoomForLargeText(byLabel("Late only"));
  });

  it("is a plain button when it opens the filter sheet", async () => {
    await show(<FilterChip label="Filters" icon={icons.filters} onPress={() => {}} />);
    expect(byLabel("Filters").getAttribute("role")).toBe("button");
    expect(byLabel("Filters").hasAttribute("aria-checked")).toBe(false);
  });

  it("is one of several when only one can be on", async () => {
    await show(<FilterChip label="Tomorrow" choice="one" on onPress={() => {}} />);
    expect(byLabel("Tomorrow").getAttribute("role")).toBe("radio");
    expect(byLabel("Tomorrow").getAttribute("aria-checked")).toBe("true");
  });
});
