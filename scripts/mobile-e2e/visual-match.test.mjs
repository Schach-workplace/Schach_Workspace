// U-BASE-04. Run: node --test scripts/mobile-e2e/visual-match.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { compareImages } from "./lib/compare.mjs";
import { createImage, fillRect, paste, resize } from "./lib/image.mjs";
import { decodePng, encodePng, readPng, writePng } from "./lib/png.mjs";
import { loadDesign, visualMatch } from "./visual-match.mjs";

const limit = { timeout: 20_000 };
const pictures = fileURLToPath(new URL("../../docs/mobile-design/pictures/", import.meta.url));
const script = fileURLToPath(new URL("./visual-match.mjs", import.meta.url));
const folder = mkdtempSync(join(tmpdir(), "visual-match-"));
after(() => rmSync(folder, { recursive: true, force: true }));

/** A PNG made by hand, so that the reader is not only tested with our own writer. */
function handmade({ width, height, colorType, rows, extra = [] }) {
  const chunk = (type, body) => {
    const named = Buffer.concat([Buffer.from(type, "latin1"), Buffer.from(body)]);
    const length = Buffer.alloc(4);
    const check = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    check.writeUInt32BE(crc32(named));
    return Buffer.concat([length, named, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, colorType, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    ...extra.map(([type, body]) => chunk(type, body)),
    chunk("IDAT", deflateSync(Buffer.from(rows.flat()))),
    chunk("IEND", []),
  ]);
}

/** A simple screen: a dark bar and some cards. `move` shifts the cards, in points. */
function screen({ height = 844, move = 0, card = [255, 255, 255] } = {}) {
  const image = createImage(780, height * 2, [244, 245, 246]);
  fillRect(image, 0, 88, 780, 104, [34, 37, 39]);
  for (const [index, y] of [130, 250, 420, 560].entries()) {
    fillRect(image, 32, (y + move) * 2, 716, 160, card);
    fillRect(image, 64, (y + move + 20) * 2, 200 + index * 90, 24, [34, 37, 39]);
  }
  return image;
}

test("reads palette pictures with transparency", limit, () => {
  const image = decodePng(handmade({
    width: 2, height: 2, colorType: 3,
    rows: [[0, 0, 1], [0, 2, 0]],
    extra: [["PLTE", [255, 0, 0, 0, 255, 0, 0, 0, 255]], ["tRNS", [255, 128]]],
  }));
  assert.deepEqual([...image.data], [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 255, 0, 0, 255]);
});

test("reads RGBA with every row filter", limit, () => {
  // Two pixels per row. Every row holds the same picture data, written with another filter.
  const image = decodePng(handmade({
    width: 2, height: 5, colorType: 6,
    rows: [
      [0, 10, 20, 30, 255, 50, 60, 70, 200],
      [1, 10, 20, 30, 255, 40, 40, 40, 201],
      [2, 0, 0, 0, 0, 0, 0, 0, 0],
      [3, 5, 10, 15, 128, 20, 20, 20, 229],
      [4, 0, 0, 0, 0, 0, 0, 0, 0],
    ],
  }));
  for (let y = 0; y < 5; y++)
    assert.deepEqual([...image.data.subarray(y * 8, y * 8 + 8)], [10, 20, 30, 255, 50, 60, 70, 200], `row ${y}`);
});

test("reads gray and RGB, and refuses what it cannot read", limit, () => {
  assert.deepEqual([...decodePng(handmade({ width: 2, height: 1, colorType: 0, rows: [[0, 7, 9]] })).data], [7, 7, 7, 255, 9, 9, 9, 255]);
  assert.deepEqual([...decodePng(handmade({ width: 1, height: 1, colorType: 2, rows: [[0, 1, 2, 3]] })).data], [1, 2, 3, 255]);
  assert.throws(() => decodePng(Buffer.from("no picture at all, only some text here")), /not a PNG/);
});

test("writes what it reads, with and without transparency", limit, () => {
  for (const alpha of [255, 90]) {
    const image = createImage(5, 4, [12, 200, 77]);
    image.data[3] = alpha;
    image.data[4] = 250;
    assert.deepEqual(decodePng(encodePng(image)), image);
  }
});

test("scales down by area and up between pixels", limit, () => {
  const image = createImage(4, 2, [0, 0, 0]);
  fillRect(image, 1, 0, 1, 2, [200, 200, 200]);
  assert.deepEqual([...resize(image, 2, 1).data], [100, 100, 100, 255, 0, 0, 0, 255]);
  const plain = resize(createImage(3, 3, [9, 90, 200]), 7, 8);
  assert.deepEqual(plain, createImage(7, 8, [9, 90, 200]));
});

test("a design picture against itself has no difference", limit, () => {
  const design = loadDesign("Tasks");
  const result = compareImages(design, design);
  assert.equal(result.percent, 0);
  assert.equal(result.boxes.length, 0);
  assert.equal(result.offset.offset, 0);
});

test("two different design pictures have a clear difference", limit, () => {
  const result = compareImages(loadDesign("Tasks"), loadDesign("SignIn"));
  assert.ok(result.percent > 20, `only ${result.percent}%`);
  assert.ok(result.boxes.length > 0);
});

test("a moved part is found and measured in points", limit, () => {
  const half = compareImages(screen(), screen({ move: 1 }));
  assert.equal(half.percent, 0, "1 point is allowed");
  assert.equal(half.offset.offset, 1, "but it is still reported");
  const result = compareImages(screen(), screen({ move: 6 }));
  assert.ok(result.percent > 0);
  assert.ok(result.bands.some((band) => band.clear && band.offset === 6), JSON.stringify(result.bands));
});

test("a slightly wrong colour of a plain area is found", limit, () => {
  const result = compareImages(screen(), screen({ card: [236, 236, 236] }));
  assert.ok(result.percent > 10);
  assert.ok(result.boxes.some((box) => Math.abs(box.x - 16) <= 1 && Math.abs(box.w - 358) <= 2), JSON.stringify(result.boxes));
});

test("different heights: only the common part is compared", limit, () => {
  const short = screen();
  const long = createImage(780, 3000, [244, 245, 246]);
  paste(long, short, 0, 0);
  fillRect(long, 0, 2000, 780, 300, [200, 0, 0]);
  for (const [design, app] of [[short, long], [long, short]]) {
    const result = compareImages(design, app);
    assert.equal(result.percent, 0);
    assert.equal(result.region.y1, short.height);
  }
});

test("the status bar, --app-top, --crop and --from-bottom", limit, () => {
  const design = screen();
  const bar = screen();
  fillRect(bar, 0, 0, 780, 88, [255, 0, 0]);
  assert.equal(compareImages(design, bar).percent, 0);
  assert.ok(compareImages(design, bar, { top: 0 }).percent > 1);

  // The same screen on a phone whose status bar is 24 points high.
  const low = createImage(780, design.height - 40, [244, 245, 246]);
  low.data.set(design.data.subarray(40 * 780 * 4));
  assert.ok(compareImages(design, low).percent > 1);
  assert.equal(compareImages(design, low, { appTop: 24 }).percent, 0);
  assert.equal(compareImages(design, low, { fromBottom: true }).percent, 0);
  assert.equal(compareImages(design, bar, { crop: { x: 0, y: 44, w: 390, h: 52 } }).percent, 0);
  assert.throws(() => compareImages(design, bar, { crop: { x: 400, y: 0, w: 10, h: 10 } }), /Nothing is left/);
});

test("the command writes both pictures and does not judge", limit, () => {
  // A phone screenshot has another width: 1080 pixels.
  const shot = join(folder, "shot.png");
  const design = readPng(join(pictures, "SignIn.png"));
  writePng(shot, resize(design, 1080, Math.round((design.height * 1080) / 780)));
  const run = spawnSync(process.execPath, [script, "SignIn", shot, "--out", folder], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Different: \d+[.]\d\d%/);
  assert.doesNotMatch(run.stdout, /passed/i);
  assert.ok(Number(/Different: ([\d.]+)%/.exec(run.stdout)[1]) < 1, run.stdout);
  assert.equal(readPng(join(folder, "SignIn-compare.png")).width, 24 + 3 * 804);
  assert.deepEqual(readFileSync(join(folder, "SignIn.png")), readFileSync(shot));
});

test("--large only places side by side", limit, () => {
  const shot = join(folder, "large.png");
  writePng(shot, screen({ height: 1200 }));
  const { result, comparePath } = visualMatch(["Tasks", shot, "--large", "--out", folder]);
  assert.equal(result, undefined);
  assert.match(comparePath, /Tasks-large-compare[.]png$/);
  assert.equal(readPng(comparePath).width, 24 + 2 * 804);
});

test("wrong input gives a clear text and writes nothing", limit, () => {
  const shot = join(folder, "shot2.png");
  writePng(shot, screen());
  assert.throws(() => visualMatch(["NoSuchScreen", shot, "--out", folder]), /no design picture/);
  assert.throws(() => visualMatch(["Colours", shot, "--out", folder]), /not a phone screen/);
  assert.throws(() => visualMatch(["Tasks", shot]), /--task/);
  assert.throws(() => visualMatch(["Tasks", join(folder, "none.png"), "--out", folder]), /no screenshot/);
  assert.equal(existsSync(join(folder, "Tasks-compare.png")), false);
});
