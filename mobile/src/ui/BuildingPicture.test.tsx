// @vitest-environment happy-dom
// M2-T08.3: the picture has every layer, puts it where timeline.ts says, and is silent unless it has a label.
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LAYERS, layerAt } from "../features/shell/opening/timeline";
import { BuildingPicture } from "./BuildingPicture";

vi.mock("react-native-svg", () => {
  const part = ({ children }: { children?: ReactNode }) => createElement("i", {}, children);
  return {
    default: part, Circle: part, ClipPath: part, Defs: part, G: part,
    LinearGradient: part, Path: part, Rect: part, Stop: part,
  };
});
vi.mock("react-native-reanimated", async () => {
  const { View } = await import("react-native");
  const { CURVES, ease } = await import("../features/shell/opening/timeline");
  type Curve = keyof typeof CURVES;
  return {
    default: { View },
    cancelAnimation: () => {},
    Easing: {
      bezier: () => undefined,
      // The same curves, worked out by the tested function of the timeline
      bezierFn: (...points: number[]) => {
        const name = (Object.keys(CURVES) as Curve[]).find((key) => CURVES[key].join() === points.join());
        if (!name) throw new Error(`No curve ${points.join()}`);
        return (part: number) => ease(name, part);
      },
    },
    useAnimatedStyle: (style: () => unknown) => style(),
    useSharedValue: (start: number) => ({ get: () => start, set: () => {} }),
    withRepeat: (value: number) => value,
    withSequence: (...values: number[]) => values[0],
    withTiming: (value: number) => value,
  };
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const show = (element: ReactElement) => act(async () => root.render(element));
const layers = () =>
  [...host.querySelectorAll<HTMLElement>('[data-testid^="building-"]')].map((layer) =>
    layer.dataset.testid?.replace("building-", ""));
function moving(id: string): HTMLElement {
  const found = host.querySelector(`[data-testid="building-${id}"]`)?.firstElementChild;
  if (!found) throw new Error(`No layer ${id}`);
  return found as HTMLElement;
}
const movedBy = (id: string) => Number(/translateY\((-?[\d.e-]+)px\)/.exec(moving(id).style.transform)?.[1] ?? 0);

it("draws every layer once, and a lower floor lies over the floor above it", async () => {
  await show(<BuildingPicture />);
  const drawn = layers();
  expect([...drawn].sort()).toEqual(LAYERS.map((layer) => layer.id).sort());
  const order = ["city", "ground", "crane", "frame", "floor-4", "floor-3", "floor-2", "floor-1", "panel-01", "orange-panel", "people"];
  expect(drawn.filter((id) => id && order.includes(id))).toEqual(order);
});

it.each([700, 1200, 1700])("puts the layers at %i ms where the timeline says", async (ms) => {
  await show(<BuildingPicture step={ms} size={1.25} />);
  for (const layer of LAYERS) {
    const right = layerAt(layer, ms);
    // A layer that hides behind another one is not drawn at all before it starts.
    const opacity = !layer.fades && ms < layer.start ? 0 : right.opacity;
    expect(Number(moving(layer.id).style.opacity), layer.id).toBeCloseTo(opacity, 3);
    expect(movedBy(layer.id), layer.id).toBeCloseTo(right.y * 1.25, 2);
  }
});

it("shows nothing at the first moment and everything at the end", async () => {
  await show(<BuildingPicture step={0} />);
  expect(LAYERS.map((layer) => Number(moving(layer.id).style.opacity))).toEqual(LAYERS.map(() => 0));
  await show(<BuildingPicture step={2100} />);
  expect(LAYERS.map((layer) => Number(moving(layer.id).style.opacity))).toEqual(LAYERS.map(() => 1));
  expect(LAYERS.map((layer) => movedBy(layer.id) || 0)).toEqual(LAYERS.map(() => 0));
});

it("fixes only as many panels as it is told", async () => {
  await show(<BuildingPicture pieces={4} />);
  expect(layers().filter((id) => id?.startsWith("panel-"))).toEqual(["panel-01", "panel-02", "panel-03", "panel-04"]);
  await show(<BuildingPicture pieces={40} />);
  expect(layers().filter((id) => id?.startsWith("panel-"))).toHaveLength(10);
});

it("is passed over by screen readers unless it has a description", async () => {
  await show(<BuildingPicture />);
  expect(host.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  await show(<BuildingPicture label="Mivan formwork on the top floor" />);
  expect(host.querySelector('[aria-label="Mivan formwork on the top floor"]')?.getAttribute("role")).toBe("img");
  expect(host.firstElementChild?.getAttribute("aria-hidden")).not.toBe("true");
});
