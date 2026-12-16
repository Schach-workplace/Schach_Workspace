// Connect 2.0 T021.01/T021.04: shared rich-text cases. Web and native each
// run them against the shared parser AND their own renderer: every corpus
// input must render to the expected outline (equal structure on both
// platforms) and pass the same safety checks (no executable markup, only
// http/https/mailto targets, no event-handler attributes).
import corpus from "./richText.corpus.json";
import type * as RichText from "./richText";

export interface CorpusCase {
  name: string;
  format: string;
  body: string;
  prefix?: string;
  repeat?: { unit: string; count: number };
  mentions?: { userId: string; name: string }[];
  server: "accept" | "reject";
  outline?: string;
  preserves?: boolean;
  plain?: "budget";
  maxMs?: number;
}

export const RICH_TEXT_CORPUS = corpus.cases as CorpusCase[];

export function corpusBody(c: CorpusCase): string {
  return (c.prefix ?? "") + (c.repeat ? c.repeat.unit.repeat(c.repeat.count) : "") + c.body;
}

/** How a platform marks rendered nodes: the outline type and attribute. */
export type ReadRendered = (element: Element) => { type: string; attr?: string } | null;

export interface RichRenderer {
  /** Renders a document into a fresh DOM container. */
  render(doc: RichText.RichDocument): Promise<{ root: Element; cleanup(): Promise<void> }>;
  read: ReadRendered;
}

type Part = { text: string } | { node: string };

/** Walks a rendered tree into the canonical outline notation. */
export function renderedOutline(root: Element, read: ReadRendered): string {
  const walk = (element: Element): Part[] => {
    const parts: Part[] = [];
    const push = (part: Part) => {
      const last = parts[parts.length - 1];
      if ("text" in part && last && "text" in last) last.text += part.text;
      else if (!("text" in part) || part.text) parts.push(part);
    };
    element.childNodes.forEach((child) => {
      if (child.nodeType === 3) push({ text: child.textContent ?? "" });
      else if (child.nodeType === 1) {
        const el = child as Element;
        const info = read(el);
        if (!info) walk(el).forEach(push);
        else if (info.type === "marker") return;
        else if (info.type === "break") push({ node: "break" });
        else if (info.type === "host") push({ node: `host[${info.attr ?? ""}]` });
        else {
          const inner = serialize(walk(el));
          const attr = info.attr !== undefined ? `[${info.attr}]` : "";
          push({ node: `${info.type}${attr}(${inner})` });
        }
      }
    });
    return parts;
  };
  const serialize = (parts: Part[]) =>
    parts.map((part) => ("text" in part ? JSON.stringify(part.text) : part.node)).join(" ");
  return serialize(walk(root));
}

const DANGEROUS_TAGS = new Set([
  "SCRIPT", "IFRAME", "OBJECT", "EMBED", "STYLE", "IMG", "SVG", "MATH", "FORM", "INPUT",
  "LINK", "META", "BASE", "VIDEO", "AUDIO", "FRAME", "FRAMESET", "TEMPLATE",
]);

export function registerRichTextCases(it: any, expect: any, implementation: typeof RichText, renderer: RichRenderer) {
  const { parseMessage, richOutline, richPlainText, sanitizeRichInput, messageBodyProblem, safeHref } = implementation;
  const parse = (c: CorpusCase) =>
    parseMessage(corpusBody(c), { format: c.format, mentions: c.mentions ?? [] });

  /** Safety checks every rendered tree must pass, on every platform. */
  async function assertSafe(name: string, root: Element) {
    for (const el of Array.from(root.querySelectorAll("*"))) {
      expect([name, DANGEROUS_TAGS.has(el.tagName.toUpperCase())]).toEqual([name, false]);
      for (const attribute of Array.from(el.attributes)) {
        expect([name, attribute.name, /^on/i.test(attribute.name)]).toEqual([name, attribute.name, false]);
        if (["href", "src", "action", "formaction", "xlink:href"].includes(attribute.name))
          expect([name, attribute.value, safeHref(attribute.value) === attribute.value]).toEqual([name, attribute.value, true]);
        expect([name, /javascript:|data:|vbscript:/i.test(attribute.value)]).toEqual([name, false]);
      }
      const info = renderer.read(el);
      if (info?.type === "link") {
        const href = info.attr ?? "";
        expect([name, href, safeHref(href) === href && /^(https?:\/\/|mailto:)/i.test(href)]).toEqual([name, href, true]);
      }
    }
  }

  for (const c of RICH_TEXT_CORPUS) {
    it(`corpus: ${c.name}`, async () => {
      const body = corpusBody(c);
      const started = Date.now();
      const doc = parse(c);
      const elapsed = Date.now() - started;
      if (c.maxMs) expect([c.name, elapsed <= c.maxMs]).toEqual([c.name, true]);
      // Client validation gives the server's verdict (see richtext_test.go).
      expect([c.name, messageBodyProblem(body, c.format) === ""]).toEqual([c.name, c.server === "accept"]);
      if (c.outline !== undefined) expect(richOutline(doc)).toBe(c.outline);
      if (c.preserves) expect(richPlainText(doc)).toBe(sanitizeRichInput(body));
      if (c.plain === "budget") {
        expect(doc.truncated).toBe(true);
        expect(richPlainText(doc).split("a").length).toBe(body.split("a").length);
      }
      const { root, cleanup } = await renderer.render(doc);
      try {
        // Same structure on this platform as the parser's outline.
        if (c.outline !== undefined || !c.repeat) expect(renderedOutline(root, renderer.read)).toBe(richOutline(doc));
        await assertSafe(c.name, root);
      } finally {
        await cleanup();
      }
    });
  }

  it("never renders markup from text, even when every rule is combined", async () => {
    const hostile = [
      "<script>document.body.dataset.pwned='1'</script>",
      "**<img src=x onerror=alert(1)>**",
      "> [x](javascript:alert(1))",
      "- `<iframe src=javascript:alert(1)>`",
      "```\n</code><script>alert(1)</script>\n```",
    ].join("\n");
    const doc = parseMessage(hostile, { format: "connect.rich.v1" });
    const { root, cleanup } = await renderer.render(doc);
    try {
      await assertSafe("combined", root);
      expect(root.textContent).toContain("<script>");
      expect(root.querySelector("script, img, iframe")).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it("re-checks links at render time and drops a forged href", async () => {
    const forged: RichText.RichDocument = {
      format: "connect.rich.v1",
      truncated: false,
      blocks: [
        {
          type: "paragraph",
          children: [{ type: "link", href: "javascript:alert(1)", text: "forged", host: "x", labeled: false }],
        },
      ],
    };
    const { root, cleanup } = await renderer.render(forged);
    try {
      await assertSafe("forged", root);
      expect(renderedOutline(root, renderer.read)).toBe('paragraph("forged")');
    } finally {
      await cleanup();
    }
  });
}
