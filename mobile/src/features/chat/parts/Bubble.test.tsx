// @vitest-environment happy-dom
// C-CHAT-01: a bubble in every state has a sign and a word, and is read as one sentence.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Text } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messageReceipt, parseReceipts } from "../../../../../shared/communication/receipts";
import { Bubble, sentState, type BubbleProps } from "./Bubble";
import { ReactionSign } from "./ReactionSign";
import { TaskButton } from "./TaskButton";

const phone = vi.hoisted(() => ({ fontScale: 1 }));

// Every icon becomes <i data-icon="its name">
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
  return { ...web, useWindowDimensions: () => ({ width: 360, height: 800, scale: 2, fontScale: phone.fontScale }) };
});

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  phone.fontScale = 1;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const show = (element: ReactElement) => act(async () => root.render(element));
const bubble = (props: Partial<BubbleProps> = {}) =>
  show(
    <Bubble name="Aditi Rao" words="The slab is finished" time="4:10 pm" testID="bubble" {...props}>
      <Text>The slab is finished</Text>
    </Bubble>,
  );
function find(selector: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`Nothing matches ${selector} in ${host.innerHTML}`);
  return found;
}
const byLabel = (label: string) => find(`[aria-label="${label}"]`);
const press = (label: string) => act(async () => byLabel(label).click());
const iconNames = () => [...host.querySelectorAll("[data-icon]")].map((icon) => icon.getAttribute("data-icon"));

describe("Bubble", () => {
  it.each([
    ["waiting", "Waiting for internet", "time"],
    ["sending", "Sending", "time"],
    ["sent", "Sent", "check"],
    ["received", "Received", "delivered"],
    ["seen", "Seen", "delivered"],
    ["notSent", "Not sent", "missing"],
  ] as const)("shows my message that is %s with a sign and a word", async (state, words, icon) => {
    await bubble({ own: true, state });
    expect(byLabel(`You: The slab is finished, 4:10 pm, ${words}`).textContent).toBe(`The slab is finished4:10 pm${words}`);
    expect(iconNames()).toEqual([icon]);
  });

  it("says how many people of a group have seen it", async () => {
    await bubble({ own: true, state: "seen", seenBy: 5 });
    expect(byLabel("You: The slab is finished, 4:10 pm, Seen by 5")).toBeTruthy();
  });

  it("never shows a state on the message of another person", async () => {
    await bubble({ state: "seen" });
    expect(byLabel("Aditi Rao: The slab is finished, 4:10 pm")).toBeTruthy();
    expect(iconNames()).toEqual([]);
  });

  it("shows the name only where it is wanted, and always speaks it", async () => {
    await bubble();
    expect(host.textContent).not.toContain("Aditi Rao");
    await bubble({ showName: true });
    expect(byLabel("Aditi Rao: The slab is finished, 4:10 pm").textContent).toContain("Aditi Rao");
  });

  it("does not put a comma after a full stop", async () => {
    await bubble({ words: "The slab is finished." });
    expect(byLabel("Aditi Rao: The slab is finished. 4:10 pm")).toBeTruthy();
  });

  it("marks an edited message", async () => {
    await bubble({ edited: true });
    expect(byLabel("Aditi Rao: The slab is finished, 4:10 pm, edited").textContent).toContain("Edited");
    expect(iconNames()).toEqual(["edit"]);
  });

  it("keeps the place of a removed message, without its words and without options", async () => {
    const onOptions = vi.fn();
    await bubble({
      own: true,
      state: "seen",
      edited: true,
      removed: true,
      forwarded: "Forwarded from Site team",
      quote: { name: "Dev", words: "Secret", onPress: vi.fn() },
      onOptions,
    });
    const removed = byLabel("You: Message removed, 4:10 pm");
    expect(removed.textContent).toBe("Message removed4:10 pm");
    expect(iconNames()).toEqual(["remove"]);
    expect(host.querySelector("[role=button]")).toBeNull();
    await press("You: Message removed, 4:10 pm");
    expect(onOptions).not.toHaveBeenCalled();
  });

  it.each([
    ["an automation", { automated: "Daily report" }, "Sent automatically, Daily report", "settings"],
    ["an automation without a name", { automated: true }, "Sent automatically", "settings"],
    ["a person from outside", { guest: "Mehta Works" }, "Guest, Mehta Works", "person"],
    ["a person from outside without organisation", { guest: true }, "Guest", "person"],
    ["another chat", { forwarded: "Forwarded from Site team" }, "Forwarded from Site team", "forward"],
  ])("says that a message comes from %s", async (_name, props, words, icon) => {
    await bubble(props);
    expect(byLabel(`Aditi Rao, ${words}: The slab is finished, 4:10 pm`).textContent).toContain(words);
    expect(iconNames()).toEqual([icon]);
  });

  it("opens the options with a tap", async () => {
    const onOptions = vi.fn();
    await bubble({ onOptions });
    const button = byLabel("Aditi Rao: The slab is finished, 4:10 pm");
    expect(button.getAttribute("role")).toBe("button");
    await press("Aditi Rao: The slab is finished, 4:10 pm");
    expect(onOptions).toHaveBeenCalledTimes(1);
  });

  it("does what the content wants with a tap, when it wants something", async () => {
    const onPress = vi.fn();
    const onOptions = vi.fn();
    await bubble({ onPress, onOptions });
    await press("Aditi Rao: The slab is finished, 4:10 pm");
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onOptions).not.toHaveBeenCalled();
  });

  it("is a frame for a card with its own buttons, such as a meeting", async () => {
    const onJoin = vi.fn();
    const onOptions = vi.fn();
    await show(
      <Bubble name="Aditi Rao" words="Meeting invitation" time="4:10 pm" controls onOptions={onOptions}>
        <TaskButton code="SCH-1001" onPress={onJoin} />
      </Bubble>,
    );
    await press("Open SCH-1001");
    expect(onJoin).toHaveBeenCalledTimes(1);
    expect(onOptions).not.toHaveBeenCalled();
    // The whole sentence stands on the line with the time, beside the buttons and not around them
    const sentence = byLabel("Aditi Rao: Meeting invitation, 4:10 pm");
    expect(sentence.querySelector("[role=button]")).toBeNull();
    await press("Aditi Rao: Meeting invitation, 4:10 pm");
    expect(onOptions).toHaveBeenCalledTimes(1);
  });

  it("gets wider with large text and has no fixed height", async () => {
    await bubble();
    expect(find("[data-testid=bubble]").style.maxWidth).toBe("304px");
    phone.fontScale = 2;
    await bubble({ edited: true });
    expect(find("[data-testid=bubble]").style.maxWidth).toBe("100%");
    expect(find("[data-testid=bubble]").style.height).toBe("");
  });
});

describe("sentState", () => {
  const receipts = (members: { userId: string; read: number; delivered: number }[]) => parseReceipts({ available: true, members });

  it("says nothing about Seen in a group of 9", () => {
    const view = parseReceipts({ available: false, reason: "group_too_large" });
    expect(sentState(messageReceipt(view, 4), false)).toEqual({ state: "sent" });
  });

  it("goes from sent to received to seen", () => {
    expect(sentState(messageReceipt(receipts([{ userId: "a", read: 0, delivered: 3 }]), 4), true)).toEqual({ state: "sent" });
    expect(sentState(messageReceipt(receipts([{ userId: "a", read: 0, delivered: 4 }]), 4), true)).toEqual({ state: "received" });
    expect(sentState(messageReceipt(receipts([{ userId: "a", read: 4, delivered: 4 }]), 4), true)).toEqual({ state: "seen" });
  });

  it("counts the people in a small group", () => {
    const view = receipts([
      { userId: "a", read: 4, delivered: 4 },
      { userId: "b", read: 5, delivered: 5 },
      { userId: "c", read: 1, delivered: 4 },
    ]);
    expect(sentState(messageReceipt(view, 4), false)).toEqual({ state: "seen", seenBy: 2 });
  });
});

describe("ReactionSign", () => {
  it("shows a number from two on, and says which one is mine", async () => {
    await show(<ReactionSign reactions={[{ emoji: "👍", count: 2, mine: true }, { emoji: "🎉", count: 1 }]} />);
    expect(byLabel("Reactions: 👍 2, also from you, 🎉 1").textContent).toBe("👍 2🎉");
  });

  it("shows nothing without reactions", async () => {
    await show(<ReactionSign reactions={[{ emoji: "👍", count: 0 }]} />);
    expect(host.innerHTML).toBe("");
  });
});

describe("TaskButton", () => {
  it("opens the task and says its title", async () => {
    const onPress = vi.fn();
    await show(<TaskButton code="SCH-1001" title="Check the slab" onPress={onPress} />);
    expect(byLabel("Open SCH-1001, Check the slab").textContent).toBe("Open SCH-1001");
    await press("Open SCH-1001, Check the slab");
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
