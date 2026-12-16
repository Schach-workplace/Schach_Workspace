export type Corner = "top-left" | "top-right" | "bottom-right" | "bottom-left";
const CORNERS: Corner[] = ["top-left", "top-right", "bottom-right", "bottom-left"];

/** The corner nearest to where the card was dropped. */
export function snapCorner(x: number, y: number, width: number, height: number): Corner {
  return `${y < height / 2 ? "top" : "bottom"}-${x < width / 2 ? "left" : "right"}`;
}

/** Clockwise, for the screen reader action. */
export function nextCorner(corner: Corner): Corner {
  return CORNERS[(CORNERS.indexOf(corner) + 1) % CORNERS.length];
}
