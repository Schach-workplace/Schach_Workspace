// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import MessageInteractions from "./MessageInteractions";

const env = vi.hoisted(() => ({
  pinned: false,
  reactions: {} as Record<string, [number, boolean]>,
  calls: [] as [string, string, any][],
  revision: 4,
  failCommand: false,
  failLoad: false,
}));
vi.mock("./client", () => ({
  client: {
    request: async (path: string, method = "GET", body?: any) => {
      env.calls.push([path, method, body]);
      if (path.endsWith("/interactions") && env.failLoad) throw Error("Network unavailable");
      if (!path.endsWith("/interactions") && env.failCommand) throw Error("Command rejected");
      if (path.endsWith("/interactions"))
        return {
          messageId: "m1",
          revision: env.revision,
          pinned: env.pinned,
          reactions: ["👍", "👎", "❤️", "🎉", "✅", "👀", "❓"].map((emoji) => ({
            emoji,
            count: env.reactions[emoji]?.[0] ?? 0,
            reacted: env.reactions[emoji]?.[1] ?? false,
          })),
        };
      if (path.endsWith("/reactions")) {
        const [count, mine] = env.reactions[body.emoji] ?? [0, false];
        if (body.active !== mine) env.reactions[body.emoji] = [count + (body.active ? 1 : -1), body.active];
        return { ok: true };
      }
      if (path.endsWith("/pin")) {
        env.pinned = body.pinned;
        return { ok: true };
      }
      throw Error("unexpected " + path);
    },
  },
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, disabled, selected, accessibilityLabel }: any) =>
    createElement(
      "button",
      { onClick: onPress, disabled, "aria-pressed": selected, "aria-label": accessibilityLabel ?? title },
      title,
    ),
}));
vi.mock("./ConnectPresentation", () => ({ connectStyle: {} }));

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
  env.calls = [];
  env.revision = 4;
  env.failCommand = false;
  env.failLoad = false;
});

async function mount(props: { canReact: boolean; canPin: boolean }) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      createElement(MessageInteractions, {
        root: "/companies/co/conversations/c",
        message: { id: "m1", revision: 4 },
        ...props,
      }),
    );
  });
  return host;
}
const button = (el: HTMLElement, label: RegExp) =>
  [...el.querySelectorAll("button")].find((b) => label.test(b.getAttribute("aria-label") ?? "")) as HTMLButtonElement;

it("lists every accepted reaction with selected state and toggles a reaction off", async () => {
  env.pinned = false;
  env.reactions = { "❤️": [3, true] };
  const el = await mount({ canReact: true, canPin: false });
  const reactions = [...el.querySelectorAll("button")].filter((b) => /reaction/.test(b.getAttribute("aria-label") ?? ""));
  expect(reactions).toHaveLength(7);
  const heart = button(el, /^Heart ❤️: 3 reactions, including yours/);
  expect(heart.getAttribute("aria-pressed")).toBe("true");
  expect(button(el, /pin/i)).toBeUndefined();
  await act(async () => heart.click());
  expect(env.calls).toContainEqual(["/companies/co/conversations/c/messages/m1/reactions", "POST", { emoji: "❤️", active: false }]);
  const after = button(el, /^Heart ❤️: 2 reactions, you have not reacted/);
  expect(after.getAttribute("aria-pressed")).toBe("false");
  expect(el.textContent).toMatch(/Heart reaction removed/);
});

it("offers unpin for pinned messages with the reviewed revision", async () => {
  env.pinned = true;
  env.reactions = {};
  const el = await mount({ canReact: true, canPin: true });
  await act(async () => button(el, /^Unpin message/).click());
  expect(env.calls).toContainEqual(["/companies/co/conversations/c/messages/m1/pin", "POST", { pinned: false, expectedRevision: 4 }]);
  expect(button(el, /^Pin message/)).toBeTruthy();
  expect(el.textContent).toMatch(/Message unpinned/);
});

it("keeps reactions disabled for read-only participants", async () => {
  env.pinned = false;
  env.reactions = { "👍": [1, false] };
  const el = await mount({ canReact: false, canPin: false });
  const all = [...el.querySelectorAll("button")];
  expect(all).toHaveLength(7);
  expect(all.every((b) => b.disabled)).toBe(true);
});

it("rolls back a failed reaction and re-reads the server", async () => {
  env.pinned = false;
  env.reactions = { "🎉": [2, true] };
  const el = await mount({ canReact: true, canPin: true });
  env.failCommand = true;
  await act(async () => button(el, /^Celebrate 🎉/).click());
  expect(button(el, /^Celebrate 🎉: 2 reactions, including yours/).getAttribute("aria-pressed")).toBe("true");
  expect(el.textContent).toContain("Command rejected");
  expect(env.calls.filter(([path]) => path.endsWith("/interactions"))).toHaveLength(2);
});

it("keeps the rolled-back state and warns when the command and the reload both fail", async () => {
  env.pinned = true;
  env.reactions = { "👍": [1, false] };
  const el = await mount({ canReact: true, canPin: true });
  env.failCommand = true;
  env.failLoad = true;
  await act(async () => button(el, /^Thumbs up 👍/).click());
  expect(button(el, /^Thumbs up 👍: 1 reaction, you have not reacted/).getAttribute("aria-pressed")).toBe("false");
  await act(async () => button(el, /^Unpin message/).click());
  expect(button(el, /^Unpin message/)).toBeTruthy();
  const live = el.querySelector('[aria-live="polite"]');
  expect(live?.textContent).toBe("Reactions may be out of date — reopen to refresh");
  expect(el.textContent).toContain("Command rejected");
});

it("shows a retry when the summary cannot be loaded and pins with the server revision", async () => {
  env.pinned = false;
  env.reactions = {};
  env.failLoad = true;
  env.revision = 6;
  const el = await mount({ canReact: true, canPin: true });
  expect(el.textContent).toContain("Network unavailable");
  env.failLoad = false;
  await act(async () => button(el, /^Retry loading reactions/).click());
  expect(el.textContent).not.toContain("Network unavailable");
  await act(async () => button(el, /^Pin message/).click());
  expect(env.calls).toContainEqual(["/companies/co/conversations/c/messages/m1/pin", "POST", { pinned: true, expectedRevision: 6 }]);
});
