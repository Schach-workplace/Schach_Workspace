// @vitest-environment happy-dom
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useOwnText } from "./useOwnText";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
let field: ReturnType<typeof useOwnText>;
const heard = vi.fn();
function Probe({ value }: { value: string }) {
  const own = useOwnText(value, heard);
  useLayoutEffect(() => {
    field = own;
  });
  return own.value;
}
const host = document.createElement("div");
/** The owner gives this text to the field. */
const give = (value: string) => act(async () => root.render(<Probe value={value} />));
const type = (words: string) => act(async () => field.onChangeText(words));

beforeEach(async () => {
  heard.mockClear();
  root = createRoot(host);
  await give("");
});
afterEach(() => act(async () => root.unmount()));

it("keeps the letters that were typed before the owner gave the older ones back", async () => {
  await type("W");
  expect(host.textContent).toBe("W");
  await type("We");
  await give("W");
  expect(host.textContent).toBe("We");
  await type("Wel");
  await give("Wel");
  expect(host.textContent).toBe("Wel");
  expect(heard.mock.calls.flat()).toEqual(["W", "We", "Wel"]);
});

it("takes what the owner puts in, and is empty after sending", async () => {
  await type("Hello");
  await give("Hello");
  await give("");
  expect(host.textContent).toBe("");
  await type("H");
  await give("H");
  await give("Another text");
  expect(host.textContent).toBe("Another text");
});
