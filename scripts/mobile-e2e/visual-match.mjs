// Puts a design picture and an app screenshot side by side and marks the differences.
// It never decides: a person or the reviewer looks at the picture. Needs only Node.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { compareImages, sideBySide, WIDTH } from "./lib/compare.mjs";
import { flatten, scaleToWidth } from "./lib/image.mjs";
import { readPng, writePng } from "./lib/png.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PICTURES = join(ROOT, "docs/mobile-design/pictures");
const USAGE = `Use: node scripts/mobile-e2e/visual-match.mjs <ScreenName> <screenshot.png> --task M2-T09 [options]
All numbers are points (the design is 390 points wide).
  --task M2-T09     write to docs/mobile-redesign/evidence/M2-T09/
  --out dir         write to this folder instead
  --top 44          leave out the status bar of the design
  --app-top 30      height of the status bar of the phone, if it is not the same as --top
  --bottom 0        leave out this much at the end of the common part
  --crop x,y,w,h    compare only this part of the design
  --from-bottom     put both lower edges on one line (for a tab bar, with --crop)
  --large           200% text or 360 wide: only side by side, no comparison
  --label text      extra word in the file names (--large uses "large")`;

function points(name, value, fallback) {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (value.trim() === "" || !Number.isFinite(number) || number < 0) throw new Error(`--${name} needs a number of points.`);
  return number;
}

function readCrop(value) {
  if (value === undefined) return undefined;
  const parts = value.split(",").map(Number);
  if (parts.length !== 4 || !parts.every(Number.isFinite) || parts[2] <= 0 || parts[3] <= 0)
    throw new Error("--crop needs x,y,w,h in points, for example 0,44,390,52.");
  const [x, y, w, h] = parts;
  return { x, y, w, h };
}

export function loadDesign(name) {
  // readdir and not existsSync: Windows would also accept "tasks" for "Tasks".
  if (!readdirSync(PICTURES).includes(`${name}.png`))
    throw new Error(`There is no design picture "${name}". The names are in docs/mobile-design/pictures.`);
  const design = flatten(readPng(join(PICTURES, `${name}.png`)));
  if (design.width !== WIDTH)
    throw new Error(`"${name}" is ${design.width} pixels wide. It is an overview and not a phone screen.`);
  return design;
}

function describe(result) {
  const lines = [];
  const { region, offset } = result;
  lines.push(`Heights: design ${result.heights.design}, app ${result.heights.app}.`);
  lines.push(`Compared: x ${region.x0 / 2} to ${region.x1 / 2}, y ${region.y0 / 2} to ${region.y1 / 2} of the design.`);
  lines.push(`Different: ${result.percent.toFixed(2)}% of the compared area.`);
  if (offset.empty) lines.push("Vertical offset: the area is plain, so it cannot be measured.");
  else if (!offset.clear) lines.push("Vertical offset: none found. The content is different, not only moved.");
  else lines.push(`Vertical offset of the best row alignment: ${offset.offset} (plus: the app is lower).`);
  if (offset.clear && offset.offset !== 0)
    lines.push("  If this is only the height of the phone's status bar, run it again with --app-top.");
  const moved = result.bands.filter((band) => band.clear && band.offset !== 0);
  if (moved.length) {
    lines.push("Parts that moved:");
    for (const band of moved) lines.push(`  y ${band.y} to ${band.y + band.h}: ${band.offset}`);
  }
  if (result.boxes.length) {
    lines.push(`Biggest differences (${Math.min(10, result.boxes.length)} of ${result.boxes.length}):`);
    for (const box of result.boxes.slice(0, 10)) lines.push(`  x ${box.x}, y ${box.y}, w ${box.w}, h ${box.h}`);
  }
  return lines;
}

/** Returns the result and the written paths. Throws an Error with a clear text. */
export function visualMatch(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      task: { type: "string" },
      out: { type: "string" },
      top: { type: "string" },
      "app-top": { type: "string" },
      bottom: { type: "string" },
      crop: { type: "string" },
      "from-bottom": { type: "boolean" },
      large: { type: "boolean" },
      label: { type: "string" },
    },
  });
  const [name, screenshot] = positionals;
  if (positionals.length !== 2) throw new Error(USAGE);
  if (values.task && !/^M\d+-T\d+([.]\d+)?$/.test(values.task)) throw new Error("--task needs an ID like M2-T09.");
  if (values.label && !/^[A-Za-z0-9-]+$/.test(values.label)) throw new Error("--label may only have letters, digits and -.");
  if (!values.task && !values.out) throw new Error("Give --task M2-T09 or --out dir.");
  if (!existsSync(screenshot) || !statSync(screenshot).isFile()) throw new Error(`There is no screenshot at ${screenshot}.`);
  const top = points("top", values.top, 44);
  const options = {
    top,
    appTop: points("app-top", values["app-top"], top),
    bottom: points("bottom", values.bottom, 0),
    fromBottom: values["from-bottom"] === true,
    crop: readCrop(values.crop),
  };

  const design = loadDesign(name);
  const app = scaleToWidth(flatten(readPng(screenshot)), WIDTH);
  const result = values.large ? undefined : compareImages(design, app, options);

  const folder = values.out ? resolve(values.out) : join(ROOT, "docs/mobile-redesign/evidence", values.task);
  const label = values.label ?? (values.large ? "large" : "");
  const base = join(folder, label ? `${name}-${label}` : name);
  mkdirSync(folder, { recursive: true });
  const comparePath = `${base}-compare.png`;
  const appPath = `${base}.png`;
  if (resolve(screenshot).toLowerCase() === resolve(comparePath).toLowerCase())
    throw new Error("The screenshot has the name of the result picture. Rename it first.");
  writePng(comparePath, sideBySide(design, app, result));
  if (resolve(screenshot).toLowerCase() !== resolve(appPath).toLowerCase()) copyFileSync(screenshot, appPath);
  return { result, comparePath, appPath };
}

if (import.meta.main) {
  try {
    const { result, comparePath, appPath } = visualMatch(process.argv.slice(2));
    if (result) console.log(describe(result).join("\n"));
    else console.log("Only placed side by side. Nothing was compared.");
    console.log(`Picture: ${relative(process.cwd(), comparePath)}`);
    console.log(`App screenshot: ${relative(process.cwd(), appPath)}`);
    console.log("This tool does not decide. Look at the picture.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
