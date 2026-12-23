// U-UI-03: the drift check finds a wrong screen and names its lines.
// Two tools do it: the script of the skill (npm run check:ui) and the lint rule for src/features (npm run lint).
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ESLint } from "eslint";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const mobile = path.join(__dirname, "../..");
const script = path.join(mobile, "../.claude/skills/workplace-mobile-ui/scripts/check-ui.mjs");

const WRONG = [
  'import { StyleSheet, Text, TextInput } from "react-native";',
  "export const Own = () => <><Text style={styles.label}>Name</Text><TextInput /></>;",
  "const styles = StyleSheet.create({",
  '  box: { backgroundColor: "#FF8800" },', // check-ui-ok: the wrong line that must be found
  "  label: { fontSize: 11 },", // check-ui-ok: the wrong line that must be found
  "});",
].join("\n");

const RIGHT = [
  'import { Text } from "react-native";',
  'import { Field } from "../../ui/Field";',
  'import { PersonPicker } from "../../ui/PersonPicker";',
  'import { color, text } from "../../ui/theme";',
  "export const Good = () => <Text style={[text.body, { color: color.ink }]}>Name</Text>;",
  "export const parts = [Field, PersonPicker];",
].join("\n");

describe("npm run check:ui", () => {
  let folder = "";
  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), "check-ui-"));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  const check = (source: string) => {
    writeFileSync(path.join(folder, "Own.tsx"), source);
    const { status, stdout } = spawnSync(process.execPath, [script, folder], { encoding: "utf8" });
    return { status, stdout };
  };

  it("fails and names the line of a typed colour and of a small text", () => {
    const { status, stdout } = check(WRONG);
    expect(status).toBe(1);
    expect(stdout).toMatch(/colour typed into the screen[^\n]*\n[^\n]*Own\.tsx:4 /);
    expect(stdout).toMatch(/text smaller than 14[^\n]*\n[^\n]*Own\.tsx:5 /);
    expect(stdout).toContain("2 findings in 1 files");
  });

  it("passes a page that takes its values from the theme", () => {
    const { status, stdout } = check(RIGHT);
    expect(stdout).toContain("No findings in 1 files");
    expect(status).toBe(0);
  });
});

// The real eslint.config.js. Loading it takes some seconds
describe("lint rule for src/features", { timeout: 60_000 }, () => {
  const eslint = new ESLint({ cwd: mobile });
  const lint = async (source: string, file: string) => {
    const [result] = await eslint.lintText(source, { filePath: path.join(mobile, file) });
    return (result?.messages ?? [])
      .filter((found) => found.ruleId === "no-restricted-imports")
      .map((found) => ({ line: found.line, severity: found.severity, message: found.message }));
  };

  it("finds an own text field and names the right part", async () => {
    const found = await lint(WRONG, "src/features/example/Own.tsx");
    expect(found).toEqual([{ line: 1, severity: 2, message: expect.stringContaining("Use Field") }]);
  });

  it("finds own buttons, dialogs and alerts", async () => {
    const source =
      'import { Alert, Button, Modal, Pressable, TouchableOpacity } from "react-native";\n' +
      "export const own = [Alert, Button, Modal, Pressable, TouchableOpacity];\n";
    expect(await lint(source, "src/features/example/Own.tsx")).toHaveLength(5);
  });

  it("finds an old UI file, also from a deeper folder", async () => {
    const source =
      'import { Surface } from "../../MobileUI";\n' +
      'import PersonPicker from "../../../PersonPicker";\n' +
      "export const own = [Surface, PersonPicker];\n";
    const found = await lint(source, "src/features/example/inner/Own.tsx");
    expect(found.map(({ line }) => line)).toEqual([1, 2]);
    expect(found[1]?.message).toContain("Use PersonPicker from src/ui.");
  });

  it("allows the shared parts, and lets src/ui build them", async () => {
    expect(await lint(RIGHT, "src/features/example/Good.tsx")).toEqual([]);
    expect(await lint(WRONG, "src/ui/Own.tsx")).toEqual([]);
  });
});
