import { expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ StyleSheet: { create: (s: unknown) => s, absoluteFill: {} }, View: "div" }));
vi.mock("../../../ui/theme", () => ({ space: { xs: 4, near: 10 } }));
const { placeOver } = await import("./OverMessage");

it("stands over the message", () => {
  expect(placeOver({ top: 300, bottom: 360, room: 600 }, 54)).toBe(246);
});

it("stands under the message when there is no room over it", () => {
  expect(placeOver({ top: 20, bottom: 80, room: 600 }, 54)).toBe(84);
  expect(placeOver({ top: -40, bottom: 30, room: 600 }, 54)).toBe(34);
});

it("stands at the top of the list over a message that fills the page", () => {
  expect(placeOver({ top: -200, bottom: 700, room: 600 }, 54)).toBe(4);
});

it("is away when the message is scrolled away", () => {
  expect(placeOver({ top: -90, bottom: -10, room: 600 }, 54)).toBeNull();
  expect(placeOver({ top: 610, bottom: 660, room: 600 }, 54)).toBeNull();
});
