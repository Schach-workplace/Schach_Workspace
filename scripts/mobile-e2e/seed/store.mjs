// Local files of the test data in data/mobile-e2e (ignored by git): passwords, codes, links, and what is done.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const FOLDER = path.join(root, "data", "mobile-e2e");
const file = (name) => path.join(FOLDER, name);

export function readJson(name) {
  return existsSync(file(name)) ? JSON.parse(readFileSync(file(name), "utf8")) : undefined;
}

export function writeJson(name, value) {
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(file(name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

/** The public password of the demo people. It is in README.md, so it is not written here again. */
export function demoPassword() {
  if (process.env.E2E_DEMO_PASSWORD) return process.env.E2E_DEMO_PASSWORD;
  const match = /`founder@schach\.demo`\s*\|\s*`([^`]+)`/.exec(readFileSync(path.join(root, "README.md"), "utf8"));
  if (!match) throw new Error("README.md does not show the demo password any more. Set E2E_DEMO_PASSWORD.");
  return match[1];
}

/** The password of the added people: E2E_PASSWORD, or the one of the last run, or a new random one. */
export function addedPassword() {
  const saved = readJson("test-password.json")?.password;
  const password = process.env.E2E_PASSWORD || saved || `Local-${randomBytes(12).toString("hex")}`;
  if (password.length < 8) throw new Error("E2E_PASSWORD needs at least 8 characters.");
  if (password !== saved) writeJson("test-password.json", { password });
  return password;
}

/** What is already in this database. "database" is an id that is new in every new database. */
export class Progress {
  constructor(database) {
    const saved = readJson("seed-state.json");
    this.state = saved?.database === database ? saved : { database, done: {} };
  }
  get(key) {
    return this.state.done[key];
  }
  set(key, value) {
    this.state.done[key] = value ?? true;
    writeJson("seed-state.json", this.state);
  }
}
