// Words that stand outside a Text stop the app on a phone (not in the browser). This reads every page and part.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const src = join(import.meta.dirname, "..");
const files = readdirSync(src, { recursive: true, encoding: "utf8" })
  .map((file) => join(src, file))
  .filter((file) => file.endsWith(".tsx") && !file.includes(".test.") && !file.endsWith(".web.tsx"));

/** Text, Animated.Text and so on, and our own small parts that put their words in a Text */
const holdsWords = (tag: string) => /Text$/.test(tag) || ["Meta", "SignLine", "Quiet", "Line"].includes(tag);

function wordsOutsideText(name: string, code: string): string[] {
  const source = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node, inside: boolean) => {
    // A value of a prop is not a child: it begins again outside
    let now = ts.isJsxAttribute(node) ? false : inside;
    if (ts.isJsxElement(node)) now = holdsWords(node.openingElement.tagName.getText(source)) || inside;
    const child = ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent) ? node.expression : undefined;
    const words =
      (ts.isJsxText(node) && node.text.trim()) ||
      (child && (ts.isStringLiteral(child) || ts.isTemplateLiteral(child)) && child.getText(source).slice(1, -1));
    if (words && !now) found.push(`${name}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`);
    ts.forEachChild(node, (next) => visit(next, now));
  };
  visit(source, false);
  return found;
}

it("finds words outside a Text", () => {
  expect(wordsOutsideText("a.tsx", "const a = <View>Hello</View>;")).toEqual(["a.tsx:1"]);
  expect(wordsOutsideText("a.tsx", "const a = <View>{`Hello ${name}`}</View>;")).toEqual(["a.tsx:1"]);
  expect(wordsOutsideText("a.tsx", "const a = <Text>Hello <Text>you</Text></Text>;")).toEqual([]);
  expect(wordsOutsideText("a.tsx", 'const a = <Row label="Hello" />;')).toEqual([]);
});

it("discovers the app screens and components", () => {
  expect(files.length).toBeGreaterThan(300);
});

// Bound the synchronous TypeScript parse work per test as the app grows.
const batchSize = 50;
for (let start = 0; start < files.length; start += batchSize) {
  const batch = files.slice(start, start + batchSize);
  it(`has no words outside a Text in files ${start + 1} to ${start + batch.length}`, () => {
    expect(batch.flatMap((file) => wordsOutsideText(relative(src, file), readFileSync(file, "utf8")))).toEqual([]);
  });
}
