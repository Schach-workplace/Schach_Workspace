import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";
it("keeps literal JSX text inside native Text in all M7 finance and Account consumers", () => {
  const failures: string[] = [];
  const directory = join(import.meta.dirname);
  for (const file of readdirSync(directory).filter(
    (f) =>
      /^(AccountScreen|Finance|ExpenseReceiptAssistance).*\.tsx$/.test(f) &&
      !f.includes(".test."),
  )) {
    const source = ts.createSourceFile(
      file,
      readFileSync(join(directory, file), "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    function visit(node: ts.Node, text = false) {
      if (ts.isJsxElement(node)) {
        const tag = node.openingElement.tagName.getText(source);
        text = tag === "Text" || tag === "StatusNotice";
      }
      if (
        (ts.isJsxText(node) && node.text.trim()) ||
        (ts.isJsxExpression(node) &&
          node.expression &&
          ts.isStringLiteral(node.expression) &&
          node.expression.text)
      ) {
        if (!text)
          failures.push(
            file +
              ":" +
              (source.getLineAndCharacterOfPosition(node.getStart(source))
                .line +
                1),
          );
      }
      ts.forEachChild(node, (child) => visit(child, text));
    }
    visit(source);
  }
  expect(failures).toEqual([]);
});
