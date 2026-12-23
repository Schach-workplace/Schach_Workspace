// Compares a design picture with an app screenshot. Both are 780 pixels wide: 2 pixels are 1 point.
import { createImage, drawHeading, fillRect, paste } from "./image.mjs";

export const WIDTH = 780;
export const PX = 2;
const CELL = 8; // Differences are grouped in squares of 4 points.
const NEAR = 2; // A pixel may sit up to 1 point away.
const EDGE_LIMIT = 40; // Text and edges are drawn differently on every system.
const FLAT_LIMIT = 8; // A plain area must have the right colour.
const RED = [225, 29, 46];
const DARK = [34, 37, 39];

const toPoints = (pixels) => Math.round((pixels / PX) * 2) / 2;

/** Slightly soft copy, and a mark for pixels in a plain area. Nothing outside the rectangle has an effect. */
function prepare({ width, height, data }, left, right, top, bottom) {
  const soft = new Uint8Array(width * height * 3);
  const flat = new Uint8Array(width * height);
  for (let y = top; y < bottom; y++) {
    const y0 = Math.max(top, y - 1);
    const y1 = Math.min(bottom - 1, y + 1);
    for (let x = left; x < right; x++) {
      const x0 = Math.max(left, x - 1);
      const x1 = Math.min(right - 1, x + 1);
      const count = (y1 - y0 + 1) * (x1 - x0 + 1);
      const at = y * width + x;
      let plain = 1;
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        let low = 255;
        let high = 0;
        for (let py = y0; py <= y1; py++)
          for (let px = x0; px <= x1; px++) {
            const value = data[(py * width + px) * 4 + c];
            sum += value;
            if (value < low) low = value;
            if (value > high) high = value;
          }
        soft[at * 3 + c] = Math.round(sum / count);
        if (high - low > 4) plain = 0;
      }
      flat[at] = plain;
    }
  }
  return { width, height, soft, flat, left, right, top, bottom };
}

/** True if no pixel of `b` close to (bx, by) looks like pixel (ax, ay) of `a`. */
function missing(a, ax, ay, b, bx, by, limit) {
  const from = (ay * a.width + ax) * 3;
  const like = (x, y) => {
    const to = (y * b.width + x) * 3;
    return Math.abs(a.soft[from] - b.soft[to]) <= limit &&
      Math.abs(a.soft[from + 1] - b.soft[to + 1]) <= limit &&
      Math.abs(a.soft[from + 2] - b.soft[to + 2]) <= limit;
  };
  if (like(bx, by)) return false;
  for (let y = Math.max(b.top, by - NEAR); y <= Math.min(b.bottom - 1, by + NEAR); y++)
    for (let x = Math.max(b.left, bx - NEAR); x <= Math.min(b.right - 1, bx + NEAR); x++)
      if (like(x, y)) return false;
  return true;
}

/** Which part of the design is compared, in pixels. App row = design row + shift. */
export function findRegion(design, app, { top = 44, bottom = 0, appTop = top, fromBottom = false, crop } = {}) {
  const shift = fromBottom ? app.height - design.height : Math.round((appTop - top) * PX);
  const region = {
    x0: 0,
    x1: WIDTH,
    y0: Math.max(Math.round(top * PX), -shift),
    y1: Math.min(design.height, app.height - shift) - Math.round(bottom * PX),
    shift,
  };
  if (crop) {
    region.x0 = Math.max(0, Math.round(crop.x * PX));
    region.x1 = Math.min(WIDTH, Math.round((crop.x + crop.w) * PX));
    region.y0 = Math.max(0, -shift, Math.round(crop.y * PX));
    region.y1 = Math.min(design.height, app.height - shift, Math.round((crop.y + crop.h) * PX));
  }
  if (region.x1 <= region.x0 || region.y1 <= region.y0)
    throw new Error("Nothing is left to compare. Check --top, --bottom and --crop.");
  return region;
}

/** Mean brightness of each row in small blocks: a fingerprint of the row. */
function rowMarks(image, x0, x1) {
  const blocks = Math.max(1, Math.round((x1 - x0) / 30));
  const marks = new Float32Array(image.height * blocks);
  for (let y = 0; y < image.height; y++)
    for (let b = 0; b < blocks; b++) {
      const from = x0 + Math.floor(((x1 - x0) * b) / blocks);
      const to = x0 + Math.floor(((x1 - x0) * (b + 1)) / blocks);
      let sum = 0;
      for (let x = from; x < to; x++) {
        const i = (y * image.width + x) * 4;
        sum += image.data[i] * 0.3 + image.data[i + 1] * 0.59 + image.data[i + 2] * 0.11;
      }
      marks[y * blocks + b] = sum / (to - from);
    }
  return { blocks, marks, height: image.height };
}

/** Best vertical offset in pixels. Plus: the app content sits lower than the design. */
function bestOffset(a, b, y0, y1, shift, range) {
  const { blocks } = a;
  let content = 0;
  for (let y = y0 + 1; y < y1; y++)
    for (let c = 0; c < blocks; c++) content = Math.max(content, Math.abs(a.marks[y * blocks + c] - a.marks[(y - 1) * blocks + c]));
  if (content < 3) return { empty: true, offset: 0, clear: false };

  const cost = (offset) => {
    let sum = 0;
    let rows = 0;
    for (let y = y0; y < y1; y++) {
      const other = y + shift + offset;
      if (other < 0 || other >= b.height) continue;
      rows++;
      for (let c = 0; c < blocks; c++) sum += Math.abs(a.marks[y * blocks + c] - b.marks[other * blocks + c]);
    }
    return rows * 2 >= y1 - y0 ? sum / rows / blocks : Infinity;
  };
  const start = cost(0);
  let best = { offset: 0, value: start };
  for (let step = 1; step <= range; step++)
    for (const offset of [step, -step]) {
      const value = cost(offset);
      if (value < best.value - 1e-6) best = { offset, value };
    }
  // Only a much better place counts. Otherwise the content is different, not moved.
  const clear = best.offset === 0 || best.value < start * 0.6;
  return { empty: false, offset: clear ? best.offset : 0, clear };
}

function findBoxes(mask, width, height) {
  const columns = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const counts = new Uint32Array(columns * rows);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (mask[y * width + x]) counts[Math.floor(y / CELL) * columns + Math.floor(x / CELL)]++;

  const seen = new Uint8Array(counts.length);
  const boxes = [];
  for (let first = 0; first < counts.length; first++) {
    if (!counts[first] || seen[first]) continue;
    seen[first] = 1;
    const queue = [first];
    const box = { x0: width, y0: height, x1: 0, y1: 0, pixels: 0 };
    while (queue.length) {
      const cell = queue.pop();
      const cx = cell % columns;
      const cy = Math.floor(cell / columns);
      box.pixels += counts[cell];
      for (let y = cy * CELL; y < Math.min(height, (cy + 1) * CELL); y++)
        for (let x = cx * CELL; x < Math.min(width, (cx + 1) * CELL); x++)
          if (mask[y * width + x]) {
            box.x0 = Math.min(box.x0, x);
            box.y0 = Math.min(box.y0, y);
            box.x1 = Math.max(box.x1, x + 1);
            box.y1 = Math.max(box.y1, y + 1);
          }
      for (let ny = Math.max(0, cy - 1); ny <= Math.min(rows - 1, cy + 1); ny++)
        for (let nx = Math.max(0, cx - 1); nx <= Math.min(columns - 1, cx + 1); nx++) {
          const next = ny * columns + nx;
          if (counts[next] && !seen[next]) {
            seen[next] = 1;
            queue.push(next);
          }
        }
    }
    boxes.push(box);
  }
  return boxes.sort((a, b) => b.pixels - a.pixels);
}

/**
 * design and app: images of 780 pixels width without transparency.
 * All numbers of the result are points. y counts from the top of the design picture.
 */
export function compareImages(design, app, options = {}) {
  if (design.width !== WIDTH || app.width !== WIDTH) throw new Error("Both pictures must be 780 pixels wide.");
  const region = findRegion(design, app, options);
  const { x0, x1, y0, y1, shift } = region;
  const a = prepare(design, x0, x1, y0, y1);
  const b = prepare(app, x0, x1, y0 + shift, y1 + shift);
  const mask = new Uint8Array(design.width * design.height);
  let different = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const limit = a.flat[y * WIDTH + x] && b.flat[(y + shift) * WIDTH + x] ? FLAT_LIMIT : EDGE_LIMIT;
      if (missing(a, x, y, b, x, y + shift, limit) || missing(b, x, y + shift, a, x, y, limit)) {
        mask[y * WIDTH + x] = 1;
        different++;
      }
    }

  const designRows = rowMarks(design, x0, x1);
  const appRows = rowMarks(app, x0, x1);
  const align = (from, to, range) => {
    const { offset, ...rest } = bestOffset(designRows, appRows, from, to, shift, range);
    return { ...rest, offset: toPoints(offset) };
  };
  const bands = [];
  for (let from = y0; from < y1; from += 120 * PX) {
    const to = Math.min(y1, from + 120 * PX);
    if (to - from >= 24 * PX) bands.push({ y: toPoints(from), h: toPoints(to - from), ...align(from, to, 24 * PX) });
  }
  return {
    percent: (different / ((x1 - x0) * (y1 - y0))) * 100,
    different,
    region,
    mask,
    offset: align(y0, y1, 60 * PX),
    bands,
    boxes: findBoxes(mask, WIDTH, design.height).map((box) => ({
      x: toPoints(box.x0),
      y: toPoints(box.y0),
      w: toPoints(box.x1 - box.x0),
      h: toPoints(box.y1 - box.y0),
      pixels: box.pixels,
    })),
    heights: { design: toPoints(design.height), app: toPoints(app.height) },
  };
}

/** Faded design with red differences. Gray: left out. Yellow: only one picture has this part. */
function differencePicture(design, app, { mask, region, boxes }) {
  const height = Math.max(design.height, app.height);
  const out = createImage(WIDTH, height, [255, 243, 200]);
  for (let y = 0; y < design.height; y++) {
    const inApp = y + region.shift >= 0 && y + region.shift < app.height;
    for (let x = 0; x < WIDTH; x++) {
      const i = (y * WIDTH + x) * 4;
      const gray = design.data[i] * 0.3 + design.data[i + 1] * 0.59 + design.data[i + 2] * 0.11;
      const pale = 185 + gray * 0.27;
      const inside = y >= region.y0 && y < region.y1 && x >= region.x0 && x < region.x1;
      const color = mask[y * WIDTH + x] ? RED : inside ? [pale, pale, pale] : inApp ? [pale - 45, pale - 45, pale - 45] : [pale, pale - 12, pale - 60];
      out.data[i] = color[0];
      out.data[i + 1] = color[1];
      out.data[i + 2] = color[2];
    }
  }
  for (const box of boxes.slice(0, 10)) {
    const x = box.x * PX - 4;
    const y = box.y * PX - 4;
    const w = box.w * PX + 8;
    const h = box.h * PX + 8;
    fillRect(out, x, y, w, 2, RED);
    fillRect(out, x, y + h - 2, w, 2, RED);
    fillRect(out, x, y, 2, h, RED);
    fillRect(out, x + w - 2, y, 2, h, RED);
  }
  return out;
}

/** One picture: design, app and, if there is a result, the difference. */
export function sideBySide(design, app, result) {
  const panels = [["DESIGN", design], ["APP", app]];
  if (result) panels.push(["DIFFERENCE", differencePicture(design, app, result)]);
  const gap = 24;
  const head = 60;
  const height = Math.max(...panels.map(([, image]) => image.height));
  const out = createImage(gap + panels.length * (WIDTH + gap), head + height + gap, [214, 218, 220]);
  panels.forEach(([title, image], index) => {
    const x = gap + index * (WIDTH + gap);
    drawHeading(out, title, x, 16, 4, DARK);
    paste(out, image, x, head);
  });
  return out;
}
