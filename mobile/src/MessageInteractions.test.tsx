// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import MessageInteractions from "./MessageInteractions";

const env = vi.hoisted(() => ({
  pinned: false,
  reactions: {} as Record<string, [number, boolean]>,
  calls: [] as [string, string, any][],
}));
vi.mock("./client", () => ({
  client: {
    request: async (path: string, method = "GET", body?: any) => {
      env.calls.push([path, method, body]);
      if (path.endsWith("/interactions"))
        return {
          messageId: "m1",
          revision: 4,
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
