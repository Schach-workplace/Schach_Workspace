// Simple work on images of the form { width, height, data } with RGBA data (see png.mjs).

export function createImage(width, height, [r, g, b] = [255, 255, 255]) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

/** Puts transparent pixels on white, so that only visible colours are compared. */
export function flatten(image) {
  const data = new Uint8Array(image.data.length);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = image.data[i + 3] / 255;
    for (let c = 0; c < 3; c++) data[i + c] = Math.round(image.data[i + c] * alpha + 255 * (1 - alpha));
    data[i + 3] = 255;
  }
  return { ...image, data };
}

/** For each target pixel along one side: which source pixels count, and how much. */
function weights(from, to) {
  const scale = from / to;
  return Array.from({ length: to }, (_, i) => {
    const list = [];
    if (scale > 1) {
      // Smaller: average of the covered area.
      const start = i * scale;
      const end = Math.min(from, start + scale);
      for (let p = Math.floor(start); p < end; p++) {
        const share = Math.min(end, p + 1) - Math.max(start, p);
        if (share > 1e-9) list.push([p, share / (end - start)]);
      }
    } else {
      // Bigger: between the two nearest pixels.
      const middle = Math.max(0, Math.min(from - 1, (i + 0.5) * scale - 0.5));
      const p = Math.floor(middle);
      list.push([p, 1 - (middle - p)]);
      if (p + 1 < from) list.push([p + 1, middle - p]);
    }
    return list;
  });
}

export function resize(image, width, height) {
  if (image.width === width && image.height === height) return image;
  const across = weights(image.width, width);
  const down = weights(image.height, height);
  const middle = new Float32Array(width * image.height * 4);
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < width; x++) {
      const to = (y * width + x) * 4;
      for (const [p, share] of across[x]) {
        const from = (y * image.width + p) * 4;
        for (let c = 0; c < 4; c++) middle[to + c] += image.data[from + c] * share;
      }
    }
  const data = new Uint8Array(width * height * 4);
  const row = new Float32Array(width * 4);
  for (let y = 0; y < height; y++) {
    row.fill(0);
    for (const [p, share] of down[y]) {
      const from = p * width * 4;
      for (let i = 0; i < row.length; i++) row[i] += middle[from + i] * share;
    }
    for (let i = 0; i < row.length; i++) data[y * width * 4 + i] = Math.round(row[i]);
  }
  return { width, height, data };
}

export function scaleToWidth(image, width) {
  return resize(image, width, Math.max(1, Math.round((image.height * width) / image.width)));
}

export function fillRect(image, x, y, width, height, [r, g, b]) {
  for (let py = Math.max(0, y); py < Math.min(image.height, y + height); py++)
    for (let px = Math.max(0, x); px < Math.min(image.width, x + width); px++) {
      const i = (py * image.width + px) * 4;
      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
    }
}

/** Copies the whole source to x, y. The source must fit in the width. */
export function paste(target, source, x, y) {
  if (x < 0 || y < 0 || x + source.width > target.width || y + source.height > target.height)
    throw new Error("The picture does not fit in the target.");
  for (let row = 0; row < source.height; row++) {
    const from = row * source.width * 4;
    target.data.set(source.data.subarray(from, from + source.width * 4), ((y + row) * target.width + x) * 4);
  }
}

// 5 x 7 dots, only the letters of the three headings.
const LETTERS = {
  A: "01110 10001 10001 11111 10001 10001 10001",
  C: "01110 10001 10000 10000 10000 10001 01110",
  D: "11110 10001 10001 10001 10001 10001 11110",
  E: "11111 10000 10000 11110 10000 10000 11111",
  F: "11111 10000 10000 11110 10000 10000 10000",
  G: "01110 10001 10000 10111 10001 10001 01110",
  I: "01110 00100 00100 00100 00100 00100 01110",
  N: "10001 11001 10101 10101 10011 10001 10001",
  P: "11110 10001 10001 11110 10000 10000 10000",
  R: "11110 10001 10001 11110 10100 10010 10001",
  S: "01111 10000 10000 01110 00001 00001 11110",
};

export function drawHeading(image, text, x, y, dot, color) {
  [...text].forEach((letter, index) => {
    LETTERS[letter]?.split(" ").forEach((row, line) =>
      [...row].forEach((on, column) => {
        if (on === "1") fillRect(image, x + (index * 6 + column) * dot, y + line * dot, dot, dot, color);
      }),
    );
  });
}
