// Keeps the help center true. It reads the articles in shared/help and the code of the screens that they describe.
//
//   node scripts/help/check.mjs                 says what is wrong. The tests of the app run the same check
//   node scripts/help/check.mjs seen <id> ...   the article was read again and is right (all: every article)
//   node scripts/help/check.mjs words <file>    the words of a screen, to write an article
//
// It fails when a control that an article names is not on its screen any more, when the words of a screen changed since
// the article was last read, when a page has no article, and when an article or a link is broken.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LOCK = "shared/help/seen.json";
/** The menus. Every article may name them, and a new page in a menu does not make all articles old. */
const MENUS = {
  web: ["frontend/src/App.tsx"],
  app: ["mobile/src/features/more/moreEntries.ts", "mobile/src/features/shell/tabs.ts"],
};
const full = (file) => path.join(ROOT, file);
const read = (file) => readFileSync(full(file), "utf8").replace(/\r\n/g, "\n");
const json = (file, empty) => (existsSync(full(file)) ? JSON.parse(read(file)) : empty);

const ts = (() => {
  for (const place of ["mobile", "frontend", "."]) {
    try {
      const found = createRequire(full(`${place}/package.json`))("typescript");
      if (found.createSourceFile) return found;
    } catch {
      // The next place
    }
  }
  throw new Error("Run npm ci in the folder mobile first.");
})();

const tidy = (words) => words.replace(/\s+/g, " ").trim();
/** Attributes that nobody reads on the screen. */
const SILENT = /^(className|class|style|testID|key|id|htmlFor|name|type|variant|size|role|href|src|rel|target|d|fill|viewBox|kind|tone|data-.*|aria-(describedby|labelledby|controls|live|current))$/;

/** Every text of a file that a person can see. "…" stands for a part that changes. */
export function screenWords(file, code = read(file)) {
  const found = new Set();
  const add = (words) => {
    const text = tidy(words);
    if (/[A-Za-z]{2}/.test(text)) found.add(text);
  };
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isJsxAttribute(node) && SILENT.test(node.name.getText())) return;
    if (ts.isJsxText(node)) add(node.text.replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&apos;|&rsquo;/g, "'"));
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const text = tidy(node.text);
      // A word of the screen begins with a capital letter or has a space
      if (/^[A-Z][^/]*$/.test(text) || / /.test(text)) add(text);
    } else if (ts.isTemplateExpression(node)) {
      add(node.head.text + node.templateSpans.map((span) => "…" + span.literal.text).join(""));
      node.templateSpans.forEach((span) => visit(span.expression));
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return [...found].sort();
}

const loose = (words) => tidy(words).replace(/[.…:]+$/, "").replace(/[’]/g, "'").toLowerCase();
/** Is this control on one of the screens? */
export function isShown(control, words) {
  const asked = loose(control);
  return words.some((one) => {
    if (loose(one) === asked) return true;
    if (!one.includes("…")) return false;
    const parts = one.split("…").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return parts.join("").trim().length > 2 && new RegExp(`^${parts.join(".+")}$`, "i").test(control);
  });
}

const controls = (step) => [...step.matchAll(/\*\*(.+?)\*\*/g)].map(([, words]) => words);

/** The articles without running TypeScript: the file is turned into JavaScript first. */
async function load(file) {
  const { outputText } = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
}

export async function readHelp() {
  const folder = "shared/help/topics";
  const { HELP_TOPICS } = await load("shared/help/types.ts");
  const articles = [];
  const sources = {};
  for (const name of readdirSync(full(folder)).filter((one) => one.endsWith(".ts")).sort()) {
    for (const value of Object.values(await load(`${folder}/${name}`))) if (Array.isArray(value)) articles.push(...value);
    Object.assign(sources, json(`${folder}/${name.replace(/\.ts$/, ".sources.json")}`, {}));
  }
  return { topics: HELP_TOPICS, articles, sources };
}

/** The pages that must have an article: what the menus of the website and the app offer. */
export function pages() {
  const web = [...read("frontend/src/App.tsx").matchAll(/\{ id: '([a-z-]+)' as View/g)].map(([, id]) => id);
  const app = [...read("mobile/src/features/more/moreEntries.ts").matchAll(/opens: "(\/[^"]+)"/g)].map(([, page]) => page);
  return { web: new Set(web), app: new Set(app) };
}

const appPage = (page) => ["", "/index"].some((end) => existsSync(full(`mobile/src/app${page}${end}.tsx`)));
const mark = (files) => createHash("sha256").update(JSON.stringify(files.map((file) => screenWords(file)))).digest("hex").slice(0, 16);

export async function checkHelp({ topics, articles, sources }, seen = json(LOCK, {})) {
  const wrong = [];
  const now = {};
  const ids = new Set();
  const menu = pages();
  const covered = { web: new Set(), app: new Set() };
  const cache = new Map();
  const wordsOf = (file) => cache.get(file) ?? cache.set(file, screenWords(file)).get(file);
  for (const article of articles) {
    const say = (text) => wrong.push(`${article.id}: ${text}`);
    if (ids.has(article.id)) say("two articles have this id");
    ids.add(article.id);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(article.id)) say("the id may have only small letters, numbers and -");
    if (!topics.some(({ id }) => id === article.topic)) say(`the topic ${article.topic} does not exist`);
    if (!article.web && !article.app) say("it says nothing about the website or the app");
    const seenWords = []; // of both sides: a tip can be about one of them
    for (const side of ["web", "app"]) {
      const way = article[side];
      if (!way) continue;
      const files = sources[article.id]?.[side] ?? [];
      if (!files.length) say(`the ${side} part names no source file`);
      const missing = files.filter((file) => !existsSync(full(file)));
      if (missing.length) {
        say(`source file is gone: ${missing.join(", ")}`);
        continue;
      }
      const words = [...MENUS[side], ...files].flatMap(wordsOf);
      seenWords.push(...words);
      for (const control of new Set([...way.where, ...way.steps.flatMap(controls)]))
        if (!isShown(control, words)) say(`"${control}" is not on the screens of the ${side} part`);
      if (!way.steps.length) say(`the ${side} part has no steps`);
      if (way.open) {
        if (side === "web" ? !menu.web.has(way.open) : !appPage(way.open)) say(`the page ${way.open} does not exist`);
        covered[side].add(way.open);
      }
      (now[article.id] ??= {})[side] = mark(files);
      if (seen[article.id]?.[side] !== now[article.id][side])
        say(`the words of its ${side === "web" ? "website" : "app"} screens changed. Read the article again, correct it, then run: node scripts/help/check.mjs seen ${article.id}`);
    }
    const others = [...(article.tips ?? []), ...(article.problems ?? []).flatMap(({ problem, answer }) => [problem, answer])];
    for (const control of new Set(others.flatMap(controls)))
      if (!isShown(control, seenWords)) say(`"${control}" in the tips or problems is not on its screens`);
  }
  for (const { id, related = [] } of articles)
    for (const other of related) if (!ids.has(other)) wrong.push(`${id}: the related article ${other} does not exist`);
  for (const id of Object.keys(sources)) if (!ids.has(id)) wrong.push(`${id}: has source files but no article`);
  for (const { id } of topics) if (!articles.some(({ topic }) => topic === id)) wrong.push(`topic ${id}: has no article`);
  for (const side of ["web", "app"])
    for (const page of menu[side])
      if (!covered[side].has(page) && !page.includes("[") && page !== "help" && page !== "/help")
        wrong.push(`${side === "web" ? "website" : "app"} page ${page}: no article opens it`);
  return { wrong, now };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...names] = process.argv.slice(2);
  if (command === "words") {
    console.log(names.flatMap((file) => screenWords(file)).join("\n"));
  } else {
    const help = await readHelp();
    if (command === "seen") {
      const seen = json(LOCK, {});
      const { now } = await checkHelp(help, seen);
      const next = {};
      for (const { id } of [...help.articles].sort((a, b) => a.id.localeCompare(b.id)))
        next[id] = names.includes(id) || names.includes("all") ? now[id] : seen[id];
      writeFileSync(full(LOCK), JSON.stringify(next, null, 2) + "\n");
    }
    const only = command && command !== "seen" ? command : ""; // a topic: for the person who writes it
    const { wrong } = await checkHelp(help);
    const shown = only ? wrong.filter((one) => help.articles.some(({ id, topic }) => topic === only && one.startsWith(`${id}:`))) : wrong;
    console.log(shown.length ? shown.join("\n") : `The help center is right: ${help.articles.length} articles.`);
    process.exitCode = shown.length ? 1 : 0;
  }
}
