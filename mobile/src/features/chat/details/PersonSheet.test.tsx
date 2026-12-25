// @vitest-environment happy-dom
// C-CHAT-21: paused deletion has a line; an owner must choose a new owner before leaving; Mute has three choices and
// the normal one; the sheet of a person shows only what is allowed and asks before a big change.
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddPeopleSheet } from "./AddPeopleSheet";
import { KeptFor } from "./KeptFor";
import { LeaveChatSheet } from "./LeaveChatSheet";
import { MuteSheet } from "./MuteSheet";
import { PersonSheet } from "./PersonSheet";

const env = vi.hoisted(() => ({
  say: vi.fn(),
  retention: {} as Record<string, unknown>,
  save: vi.fn(async () => ({ level: "mute", explicit: true })),
}));
vi.mock("../../../client", () => ({
  client: { request: async () => env.retention },
  NativeApiError: class extends Error {},
}));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({}) }));
vi.mock("../../../notifications", () => ({
  loadRoomLevel: async () => ({ level: "implicit", explicit: false }),
  saveRoomLevel: env.save,
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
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
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
  };
});

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.say.mockClear();
  env.save.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const show = (element: ReactElement) => act(async () => root.render(element));
const all = (label: string) => [...host.querySelectorAll<HTMLElement>(`[aria-label="${label}"]`)];
/** The last one: a question lies over the sheet that asks it. */
async function press(label: string) {
  const found = all(label).at(-1);
  if (!found) throw new Error(`Nothing is called ${label} in ${host.innerHTML}`);
  await act(async () => found.click());
}

const neha = { userId: "neha", role: "member", epoch: 1 };

describe("PersonSheet", () => {
  it("shows only Send a message to somebody without the right", async () => {
    await show(<PersonSheet person={neha} name="Neha" onMessage={() => {}} onClose={() => {}} />);
    expect(all("Send a message")).toHaveLength(1);
    expect(host.textContent).not.toMatch(/Role|Make owner|Remove/);
  });

  it("changes the role with one tap", async () => {
    const onRole = vi.fn();
    await show(<PersonSheet person={neha} name="Neha" onMessage={() => {}} onRole={onRole} onClose={() => {}} />);
    await press("Role, Member");
    await press("Moderator, Also adds and removes people");
    expect(onRole).toHaveBeenCalledWith("moderator");
  });

  it("asks before it removes a person or hands the chat over", async () => {
    const onRemove = vi.fn();
    const onOwner = vi.fn();
    await show(
      <PersonSheet person={neha} name="Neha" onMessage={() => {}} onOwner={onOwner} onRemove={onRemove} onClose={() => {}} />,
    );
    await press("Remove from this chat");
    expect(onRemove).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Remove Neha from this chat?");
    await press("Go back");
    await press("Make owner");
    expect(onOwner).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Make Neha the owner?");
    await press("Make owner");
    expect(onOwner).toHaveBeenCalledTimes(1);
  });
});

describe("LeaveChatSheet", () => {
  const sheet = { open: true, everyone: false, onClose: () => {} };

  it("asks once", async () => {
    const onLeave = vi.fn();
    await show(<LeaveChatSheet {...sheet} owner={false} people={[]} onLeave={onLeave} />);
    expect(host.textContent).toContain("Leave this chat?");
    await press("Leave");
    expect(onLeave).toHaveBeenCalledWith();
  });

  it("lets the owner leave only with a next owner", async () => {
    const onLeave = vi.fn();
    await show(<LeaveChatSheet {...sheet} owner people={[{ id: "neha", name: "Neha" }]} onLeave={onLeave} />);
    await press("Leave");
    expect(onLeave).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Choose the next owner first.");
    await press("Neha");
    // A second tap right after the first counts as a double tap
    await act(async () => new Promise((done) => setTimeout(done, 450)));
    await press("Leave");
    expect(onLeave).toHaveBeenCalledWith("neha");
  });

  it("says what to do when nobody else can own the chat", async () => {
    await show(<LeaveChatSheet {...sheet} owner people={[]} onLeave={() => {}} />);
    expect(host.textContent).toContain("archive the chat instead");
    expect(all("Leave")).toHaveLength(0);
  });
});

it("adds several people, and asks for at least one", async () => {
  const onAdd = vi.fn();
  const people = [{ id: "a", name: "Asha" }, { id: "b", name: "Bala" }];
  await show(<AddPeopleSheet open people={people} onAdd={onAdd} onClose={() => {}} />);
  await press("Add");
  expect(onAdd).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Choose at least one person.");
  await press("Asha");
  await press("Bala");
  await act(async () => new Promise((done) => setTimeout(done, 450)));
  await press("Add 2 people");
  expect(onAdd).toHaveBeenCalledWith(["a", "b"]);
});

it("offers three choices and the normal one for the alerts", async () => {
  const onClose = vi.fn();
  await show(<MuteSheet open onClose={onClose} company="c" conversation="r" />);
  const choices = [...host.querySelectorAll('[role="radio"]')];
  expect(choices.map((one) => one.getAttribute("aria-label"))).toEqual([
    "All messages", "Only when I am mentioned, Also for answers you follow", "Nothing", "Same as in my settings",
  ]);
  expect(choices.at(-1)?.getAttribute("aria-checked")).toBe("true");
  expect(host.textContent).toContain("A message that mentions you still arrives.");
  await press("Nothing");
  expect(env.save).toHaveBeenCalledWith("c", "r", "mute");
  expect(onClose).toHaveBeenCalled();
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Alerts are off" });
});

describe("KeptFor", () => {
  const rule = (days: number) => ({ days, source: "company" });
  beforeEach(() => {
    env.retention = {
      retention: { messages: rule(365), files: rule(90), recordings: rule(90) },
      version: 1,
      onHold: false,
      canEdit: false,
    };
  });

  it("says how long the chat is kept", async () => {
    await show(<KeptFor company="c" conversation="r" />);
    expect(host.textContent).toContain(
      "Messages here are deleted after 365 days, files after 90 days and recordings after 90 days.",
    );
    expect(host.textContent).not.toContain("paused");
    expect(all("Change how long this chat is kept")).toHaveLength(0);
  });

  it("has a line for paused deletion, and Change for who may change it", async () => {
    Object.assign(env.retention, {
      onHold: true,
      canEdit: true,
      companyDefault: env.retention.retention,
      overrides: { messageRetentionDays: null, fileRetentionDays: null, recordingRetentionDays: null },
      limits: { messages: 730, files: 365, recordings: 365 },
    });
    await show(<KeptFor company="c" conversation="r" />);
    expect(host.textContent).toContain("Automatic deletion is paused.");
    await press("Change how long this chat is kept");
    expect(host.textContent).toContain("Messages (days)");
    expect(host.textContent).toContain("Empty: 365 days. The most is 730 days.");
  });

  it("shows nothing when the server does not say it", async () => {
    env.retention = {};
    await show(<KeptFor company="c" conversation="r" />);
    expect(host.textContent).toBe("");
  });
});
