// Small PNG reader and writer without packages.
// Reads: 8 bits per channel, gray, gray+alpha, RGB, RGBA and palette, all row filters, not interlaced.
// An image is { width, height, data } with data = RGBA, 4 bytes per pixel.
import { readFileSync, writeFileSync } from "node:fs";
import { crc32, deflateSync, inflateSync } from "node:zlib";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const a = Math.abs(estimate - left);
  const b = Math.abs(estimate - up);
  const c = Math.abs(estimate - upLeft);
  if (a <= b && a <= c) return left;
  return b <= c ? up : upLeft;
}

/** Undo the row filters. Returns the plain bytes without the filter byte of each row. */
function unfilter(raw, stride, height, bpp) {
  if (raw.length < (stride + 1) * height) throw new Error("PNG: the picture data is too short.");
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const type = raw[y * (stride + 1)];
    const from = y * (stride + 1) + 1;
    const to = y * stride;
    if (type > 4) throw new Error(`PNG: unknown row filter ${type}.`);
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? out[to + x - bpp] : 0;
      const up = y > 0 ? out[to + x - stride] : 0;
      let add = 0;
      if (type === 1) add = left;
      else if (type === 2) add = up;
      else if (type === 3) add = (left + up) >> 1;
      else if (type === 4) add = paeth(left, up, x >= bpp && y > 0 ? out[to + x - stride - bpp] : 0);
      out[to + x] = raw[from + x] + add;
    }
  }
  return out;
}

export function decodePng(buffer) {
  if (buffer.length < 33 || !SIGNATURE.equals(buffer.subarray(0, 8))) throw new Error("This is not a PNG file.");
  let width = 0;
  let height = 0;
  let colorType = -1;
  let palette;
  let transparency;
  const parts = [];
  for (let at = 8; at + 12 <= buffer.length; ) {
    const length = buffer.readUInt32BE(at);
    const type = buffer.toString("latin1", at + 4, at + 8);
    if (at + 12 + length > buffer.length) throw new Error("PNG: the file is cut off.");
    const body = buffer.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      colorType = body[9];
      if (body[8] !== 8) throw new Error(`PNG: ${body[8]} bits per channel is not supported, only 8.`);
      if (!(colorType in CHANNELS)) throw new Error(`PNG: unknown colour type ${colorType}.`);
      if (body[12] !== 0) throw new Error("PNG: interlaced files are not supported.");
    } else if (type === "PLTE") palette = body;
    else if (type === "tRNS") transparency = body;
    else if (type === "IDAT") parts.push(body);
    else if (type === "IEND") break;
    at += 12 + length;
  }
  if (!width || !height || !parts.length) throw new Error("PNG: the file has no picture.");
  if (colorType === 3 && !palette) throw new Error("PNG: the palette is missing.");

  const channels = CHANNELS[colorType];
  const bytes = unfilter(inflateSync(Buffer.concat(parts)), width * channels, height, channels);
  const data = new Uint8Array(width * height * 4);
  // For gray and RGB, tRNS names one colour (16 bits each) that is transparent.
  const clear = transparency && (colorType === 0 || colorType === 2)
    ? Array.from({ length: channels }, (_, i) => transparency.readUInt16BE(i * 2))
    : undefined;

  for (let i = 0, from = 0, to = 0; i < width * height; i++, from += channels, to += 4) {
    if (colorType === 3) {
      const index = bytes[from];
      if (index * 3 + 2 >= palette.length) throw new Error("PNG: a pixel uses a colour outside the palette.");
      data[to] = palette[index * 3];
      data[to + 1] = palette[index * 3 + 1];
      data[to + 2] = palette[index * 3 + 2];
      data[to + 3] = transparency && index < transparency.length ? transparency[index] : 255;
    } else if (channels <= 2) {
      data[to] = data[to + 1] = data[to + 2] = bytes[from];
      data[to + 3] = channels === 2 ? bytes[from + 1] : clear && clear[0] === bytes[from] ? 0 : 255;
    } else {
      data[to] = bytes[from];
      data[to + 1] = bytes[from + 1];
      data[to + 2] = bytes[from + 2];
      data[to + 3] = channels === 4
        ? bytes[from + 3]
        : clear && clear[0] === bytes[from] && clear[1] === bytes[from + 1] && clear[2] === bytes[from + 2] ? 0 : 255;
    }
  }
  return { width, height, data };
}

function chunk(type, body) {
  const out = Buffer.alloc(body.length + 12);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, "latin1");
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

/** Writes RGB when nothing is transparent, otherwise RGBA. */
export function encodePng({ width, height, data }) {
  if (data.length !== width * height * 4) throw new Error("PNG: width, height and data do not fit together.");
  let opaque = true;
  for (let i = 3; i < data.length && opaque; i += 4) opaque = data[i] === 255;
  const channels = opaque ? 3 : 4;
  const stride = width * channels;
  const plain = new Uint8Array(stride * height);
  for (let from = 0, to = 0; from < data.length; from += 4, to += channels)
    for (let c = 0; c < channels; c++) plain[to + c] = data[from + c];

  // Row filter "up" for all rows: simple, and small for screens with flat areas.
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const to = y * (stride + 1);
    raw[to] = 2;
    for (let x = 0; x < stride; x++)
      raw[to + 1 + x] = plain[y * stride + x] - (y > 0 ? plain[(y - 1) * stride + x] : 0);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = opaque ? 2 : 6;
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 7 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export const readPng = (path) => decodePng(readFileSync(path));
export const writePng = (path, image) => writeFileSync(path, encodePng(image));
