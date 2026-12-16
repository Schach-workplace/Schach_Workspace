// Connect 2.0 T021.01: the versioned safe rich-text subset shared by the web
// and native clients.
//
// A message keeps its readable source in `body`. `format` names the grammar:
// "" (absent) is legacy plain text, RICH_TEXT_FORMAT is this subset, and any
// other value is shown as plain text, so an older build and an unknown future
// version both degrade to the readable source. Clients never render HTML: the
// parser below returns an AST, and each platform maps the AST to its own
// elements (React elements on web, nested Text spans on native).
//
// Grammar (connect.rich.v1), line based:
//   ```lang? ... ```   code block (literal; unclosed runs to the end)
//   > text             quote (one level; a nested ">" stays literal)
//   - text, * text     bullet list item (also "• ")
//   1. text, 1) text   numbered list item
//   blank line         paragraph break; other line breaks are kept
// Inline:
//   **bold**  _italic_ / *italic*  ~~strike~~  `code`
//   https://…, http://…, mailto:…   automatic links
//   [label](https://…)              labeled link, always shown with its host
//   @Name                           mention, only for server-verified people
// Safety rules:
//   - links are http, https or mailto only, ASCII, without credentials, at
//     most 2,048 characters; anything else stays literal text;
//   - bidi embedding/override/isolate controls and C0/C1 controls (except tab
//     and line feed) are removed before display and refused by the server in
//     rich messages; zero-width characters end a link and break a mention;
//   - inline nesting stops at depth 3, a document has at most 2,000 nodes,
//     and at most 20,000 UTF-16 units are parsed (the server accepts 10,000
//     code points); everything past a bound is kept as literal text.

export const RICH_TEXT_FORMAT = "connect.rich.v1";
/** Formats this build understands; "" is legacy plain text. */
export const MESSAGE_FORMATS: readonly string[] = ["", RICH_TEXT_FORMAT];

export const RICH_TEXT_LIMITS = Object.freeze({
  /** Server limit for every message body, in Unicode code points. */
  maxCharacters: 10000,
  /** Server limit for rich messages. */
  maxLines: 1000,
  /** UTF-16 units the parser formats; the rest is shown as plain text. */
  maxParseLength: 20000,
  maxInlineDepth: 3,
  maxNodes: 2000,
  maxUrlLength: 2048,
  maxLabelLength: 200,
  maxMentions: 101,
});

export type RichInline =
  | { type: "text"; text: string }
  | { type: "bold" | "italic" | "strike"; children: RichInline[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; text: string; host: string; labeled: boolean }
  | { type: "mention"; userId: string; text: string }
  | { type: "break" };

export type RichBlock =
  | { type: "paragraph"; children: RichInline[] }
  | { type: "quote"; children: RichInline[] }
  | { type: "list"; ordered: boolean; start: number; items: RichInline[][] }
  | { type: "code_block"; text: string };

export interface RichDocument {
  /** "plain" for legacy, unknown or absent formats. */
  format: typeof RICH_TEXT_FORMAT | "plain";
  blocks: RichBlock[];
  /** True when a size or node bound stopped formatting. */
  truncated: boolean;
}

/** A server-verified mention: userId "" stands for @everyone. */
export interface MentionTarget {
  userId: string;
  name: string;
}

export interface ParseOptions {
  format?: string;
  mentions?: readonly MentionTarget[];
}

// Removed before display, refused by the server in rich messages. Tab (09),
// line feed (0A) and carriage return (0D, normalized to a line feed) stay.
const FORBIDDEN_SOURCE =
  "[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\u061C\\u200E-\\u200F\\u202A-\\u202E\\u2066-\\u2069\\uFFF9-\\uFFFB]";
const FORBIDDEN = new RegExp(FORBIDDEN_SOURCE, "g");
const HAS_FORBIDDEN = new RegExp(FORBIDDEN_SOURCE);
// Go's unicode.IsSpace, so the blank check matches strings.TrimSpace.
const BLANK = /^[\t\n\v\f\r \u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]*$/;
// Unicode White_Space outside ASCII: a link may end before one of these.
const WIDE_SPACE = /[\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]/;

/** Normalizes line endings and removes hidden controls (composer and display). */
export function sanitizeRichInput(body: string): string {
  return body.replace(/\r\n?/g, "\n").replace(FORBIDDEN, "");
}

/**
 * The server's validation of a message body for a format, mirrored for the
 * composer: "" when the server accepts it, otherwise the server's message.
 * The shared corpus checks both sides give the same verdict.
 */
export function messageBodyProblem(body: string, format = ""): string {
  if (!MESSAGE_FORMATS.includes(format)) return "Unsupported message format.";
  if (BLANK.test(body) || countCodePoints(body) > RICH_TEXT_LIMITS.maxCharacters)
    return "Messages require 1–10,000 Unicode characters.";
  if (format !== RICH_TEXT_FORMAT) return "";
  if (HAS_FORBIDDEN.test(body)) return "Remove hidden control characters from the message.";
  if (body.replace(/\r\n?/g, "\n").split("\n").length > RICH_TEXT_LIMITS.maxLines)
    return "Messages can have at most 1,000 lines.";
  return "";
}

function countCodePoints(value: string): number {
  let count = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
    count++;
  }
  return count;
}

/** The mention targets of a message, from its verified IDs and display names. */
export function messageMentionTargets(
  message: { mentionIds?: readonly string[] | null; mentionAll?: boolean },
  names: Readonly<Record<string, string>>,
): MentionTarget[] {
  const targets: MentionTarget[] = [];
  for (const id of message.mentionIds ?? []) {
    const name = names[id];
    if (name) targets.push({ userId: id, name });
  }
  if (message.mentionAll) targets.push({ userId: "", name: "everyone" });
  return targets;
}

// ---------------------------------------------------------------------------
// Links

const URL_CHAR = /[A-Za-z0-9\-._~:/?#@!$&'()*+,;=%]/;
const LABELED_URL = /^[A-Za-z0-9\-._~:/?#@!$&'*+,;=%]+/;
const HOST = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/;
/**
 * A mailto target is one plain address: no query (?cc=, ?body=), no percent
 * encoding and no other RFC 6068 headers, so the host shown next to a label
 * is the only recipient and nothing is prefilled.
 */
const EMAIL_LOCAL = /^[A-Za-z0-9._+-]+$/;

/**
 * Validates a link target without a URL implementation, so every platform
 * gets the same answer. Returns the href to open and the host to show, or
 * null. Only http, https and mailto pass.
 */
export function validateHref(raw: string): { href: string; host: string } | null {
  if (!raw || raw.length > RICH_TEXT_LIMITS.maxUrlLength || !/^[\x21-\x7E]+$/.test(raw)) return null;
  const web = /^(https?):\/\/([^/?#]*)(.*)$/i.exec(raw);
  if (web) {
    const [, scheme, authority, rest] = web;
    if (authority.includes("@")) return null;
    const hostPort = /^([^:]+)(?::(\d{1,5}))?$/.exec(authority);
    if (!hostPort || hostPort[1].length > 253 || !HOST.test(hostPort[1])) return null;
    if (/["<>\\^`{|}\s]/.test(rest)) return null;
    const host = hostPort[1].toLowerCase();
    return { href: scheme.toLowerCase() + "://" + authority + rest, host };
  }
  const mail = /^mailto:([^@]+)@([^@]+)$/i.exec(raw);
  if (mail && EMAIL_LOCAL.test(mail[1]) && mail[2].length <= 253 && HOST.test(mail[2]) && mail[2].includes(".")) {
    return { href: "mailto:" + mail[1] + "@" + mail[2], host: mail[2].toLowerCase() };
  }
  return null;
}

/** The href a renderer may open, or null: rendering re-checks every link. */
export function safeHref(href: string): string | null {
  const valid = validateHref(href);
  return valid && valid.href === href ? valid.href : null;
}

// ---------------------------------------------------------------------------
// Parser

interface State {
  nodes: number;
  rich: boolean;
  mentions: MentionTarget[];
}

interface Token {
  start: number;
  end: number;
  node: RichInline;
}

/** Parses a message body into the shared AST. Never throws. */
export function parseMessage(body: string, options: ParseOptions = {}): RichDocument {
  const rich = options.format === RICH_TEXT_FORMAT;
  let source = sanitizeRichInput(typeof body === "string" ? body : "");
  let overflow = "";
  if (source.length > RICH_TEXT_LIMITS.maxParseLength) {
    let cut = RICH_TEXT_LIMITS.maxParseLength;
    const last = source.charCodeAt(cut - 1);
    if (last >= 0xd800 && last <= 0xdbff) cut--;
    overflow = source.slice(cut);
    source = source.slice(0, cut);
  }
  const mentions = (options.mentions ?? [])
    .filter((m) => m.name && !/[\n@]/.test(m.name))
    .slice(0, RICH_TEXT_LIMITS.maxMentions)
    .sort((a, b) => b.name.length - a.name.length);
  const state: State = { nodes: 0, rich, mentions };
  const blocks = rich ? parseBlocks(source, state) : plainBlocks(source, state, true);
  let truncated = state.nodes >= RICH_TEXT_LIMITS.maxNodes;
  if (overflow) {
    truncated = true;
    const tail = plainBlocks(overflow, state, false);
    blocks.push(...tail);
  }
  return { format: rich ? RICH_TEXT_FORMAT : "plain", blocks, truncated };
}

function plainBlocks(source: string, state: State, inline: boolean): RichBlock[] {
  const blocks: RichBlock[] = [];
  let lines: string[] = [];
  const flush = () => {
    if (lines.length) blocks.push({ type: "paragraph", children: inlineLines(lines, state, inline) });
    lines = [];
  };
  for (const line of source.split("\n")) {
    if (/^[ \t]*$/.test(line)) flush();
    else lines.push(line);
  }
  flush();
  return blocks;
}

function inlineLines(lines: string[], state: State, inline = true): RichInline[] {
  const out: RichInline[] = [];
  lines.forEach((line, index) => {
    if (index > 0) {
      out.push({ type: "break" });
      state.nodes++;
    }
    const parts = inline ? parseInline(line, 0, state) : [{ type: "text" as const, text: line }];
    if (!inline) state.nodes++;
    for (const part of parts) pushInline(out, part);
  });
  return out;
}

const FENCE_OPEN = /^```[A-Za-z0-9_+.#-]{0,20}[ \t]*$/;
const FENCE_CLOSE = /^```[ \t]*$/;
const BULLET = /^(?:[-*]|•) +(.*)$/;
const NUMBERED = /^(\d{1,9})[.)] +(.*)$/;

function parseBlocks(source: string, state: State): RichBlock[] {
  const lines = source.split("\n");
  const blocks: RichBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", children: inlineLines(paragraph, state) });
    paragraph = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (state.nodes >= RICH_TEXT_LIMITS.maxNodes) {
      // Formatting budget spent: the rest of the message stays literal.
      flush();
      blocks.push(...plainBlocks(lines.slice(i).join("\n"), state, false));
      break;
    }
    if (FENCE_OPEN.test(line)) {
      flush();
      let j = i + 1;
      while (j < lines.length && !FENCE_CLOSE.test(lines[j])) j++;
      blocks.push({ type: "code_block", text: lines.slice(i + 1, j).join("\n") });
      state.nodes++;
      i = j < lines.length ? j + 1 : j;
      continue;
    }
    if (line.startsWith(">")) {
      flush();
      const quoted: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) quoted.push(lines[i++].replace(/^> ?/, ""));
      state.nodes++;
      blocks.push({ type: "quote", children: inlineLines(quoted, state) });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      flush();
      const ordered = !!numbered;
      const pattern = ordered ? NUMBERED : BULLET;
      const items: RichInline[][] = [];
      let match: RegExpExecArray | null;
      while (i < lines.length && (match = pattern.exec(lines[i]))) {
        items.push(parseInline(match[ordered ? 2 : 1], 0, state));
        i++;
      }
      state.nodes++;
      blocks.push({ type: "list", ordered, start: ordered ? Number(numbered![1]) : 1, items });
      continue;
    }
    if (/^[ \t]*$/.test(line)) flush();
    else paragraph.push(line);
    i++;
  }
  flush();
  return blocks;
}

function pushInline(out: RichInline[], node: RichInline) {
  const last = out[out.length - 1];
  if (node.type === "text") {
    if (!node.text) return;
    if (last && last.type === "text") {
      out[out.length - 1] = { type: "text", text: last.text + node.text };
      return;
    }
  }
  out.push(node);
}

const WORD = /[\p{L}\p{N}_]/u;
const SPACE = /\s/u;
const PUNCTUATION = /[\s\p{P}\p{S}]/u;

function parseInline(s: string, depth: number, state: State): RichInline[] {
  const out: RichInline[] = [];
  if (state.nodes >= RICH_TEXT_LIMITS.maxNodes) {
    pushInline(out, { type: "text", text: s });
    return out;
  }
  const tokens = scanTokens(s, state);
  const tokenAt = new Map(tokens.map((t) => [t.start, t]));
  const inToken = (position: number) => {
    let low = 0;
    let high = tokens.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (tokens[mid].end <= position) low = mid + 1;
      else if (tokens[mid].start > position) high = mid - 1;
      else return true;
    }
    return false;
  };
  const emphasis = state.rich && depth < RICH_TEXT_LIMITS.maxInlineDepth;
  const closers = new Map<string, number[]>();
  if (emphasis) {
    for (const d of DELIMITERS) closers.set(d, []);
    for (let k = 1; k < s.length; k++) {
      for (const d of DELIMITERS) {
        if (isCloser(s, k, d) && !inToken(k) && !inToken(k + d.length - 1)) closers.get(d)!.push(k);
      }
    }
  }
  let text = "";
  const flush = () => {
    if (text) {
      pushInline(out, { type: "text", text });
      state.nodes++;
    }
    text = "";
  };
  let i = 0;
  while (i < s.length) {
    if (state.nodes >= RICH_TEXT_LIMITS.maxNodes) {
      text += s.slice(i);
      break;
    }
    const token = tokenAt.get(i);
    if (token) {
      flush();
      out.push(token.node);
      state.nodes++;
      i = token.end;
      continue;
    }
    if (emphasis) {
      const d = openerAt(s, i);
      if (d) {
        const k = firstAtLeast(closers.get(d)!, i + d.length + 1);
        if (k >= 0) {
          flush();
          state.nodes++;
          out.push({ type: EMPHASIS[d], children: parseInline(s.slice(i + d.length, k), depth + 1, state) });
          i = k + d.length;
          continue;
        }
        text += d;
        i += d.length;
        continue;
      }
    }
    text += s[i];
    i++;
  }
  flush();
  return out;
}

const DELIMITERS = ["**", "~~", "*", "_"] as const;
type Delimiter = (typeof DELIMITERS)[number];
const EMPHASIS: Record<Delimiter, "bold" | "italic" | "strike"> = {
  "**": "bold",
  "~~": "strike",
  "*": "italic",
  _: "italic",
};

function openerAt(s: string, i: number): Delimiter | null {
  for (const d of DELIMITERS) {
    if (!s.startsWith(d, i)) continue;
    const next = s[i + d.length];
    const previous = i > 0 ? s[i - 1] : "";
    if (d.length === 1 && (s[i + 1] === d || previous === d)) continue;
    if (!next || SPACE.test(next)) return null;
    if (previous && !PUNCTUATION.test(previous)) return null;
    return d;
  }
  return null;
}

function isCloser(s: string, k: number, d: Delimiter): boolean {
  if (!s.startsWith(d, k)) return false;
  const previous = s[k - 1];
  const next = s[k + d.length];
  if (!previous || SPACE.test(previous)) return false;
  if (d.length === 1 && (previous === d || next === d)) return false;
  return !next || PUNCTUATION.test(next);
}

function firstAtLeast(sorted: number[], value: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid] < value) low = mid + 1;
    else high = mid;
  }
  return low < sorted.length ? sorted[low] : -1;
}

function scanTokens(s: string, state: State): Token[] {
  const tokens: Token[] = [];
  // Backtick run lengths known to have no closing run after an offset. The
  // offsets are local to s, so the memo lives for this scan only.
  const unmatchedRuns = new Map<number, number>();
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    let token: Token | null = null;
    if (state.rich && ch === "`") {
      token = codeSpan(s, i, unmatchedRuns);
      if (!token) {
        i += runLength(s, i, "`");
        continue;
      }
    } else if (state.rich && ch === "[") token = labeledLink(s, i);
    else if ((ch === "h" || ch === "H" || ch === "m" || ch === "M") && !(i > 0 && /[A-Za-z0-9]/.test(s[i - 1])))
      token = autoLink(s, i);
    else if (ch === "@") token = mention(s, i, state.mentions);
    if (token) {
      tokens.push(token);
      i = token.end;
    } else i++;
  }
  return tokens;
}

function runLength(s: string, i: number, ch: string): number {
  let n = 0;
  while (s[i + n] === ch) n++;
  return n;
}

function codeSpan(s: string, i: number, unmatchedRuns: Map<number, number>): Token | null {
  const n = runLength(s, i, "`");
  const known = unmatchedRuns.get(n);
  if (known !== undefined && known <= i) return null;
  let position = i + n;
  for (;;) {
    const k = s.indexOf("`", position);
    if (k < 0) {
      unmatchedRuns.set(n, i);
      return null;
    }
    const m = runLength(s, k, "`");
    if (m === n) {
      const text = s.slice(i + n, k);
      if (!text.trim()) return null;
      return { start: i, end: k + n, node: { type: "code", text } };
    }
    position = k + m;
  }
}

function labeledLink(s: string, i: number): Token | null {
  const close = s.indexOf("]", i + 1);
  if (close < 0 || close - i - 1 > RICH_TEXT_LIMITS.maxLabelLength) return null;
  const label = s.slice(i + 1, close);
  if (!label.trim() || label.includes("[") || s[close + 1] !== "(") return null;
  const target = LABELED_URL.exec(s.slice(close + 2, close + 3 + RICH_TEXT_LIMITS.maxUrlLength));
  if (!target || s[close + 2 + target[0].length] !== ")") return null;
  const valid = validateHref(target[0]);
  if (!valid) return null;
  return {
    start: i,
    end: close + 3 + target[0].length,
    node: { type: "link", href: valid.href, text: label, host: valid.host, labeled: true },
  };
}

function autoLink(s: string, i: number): Token | null {
  const scheme = /^(?:https?:\/\/|mailto:)/i.exec(s.slice(i, i + 8));
  if (!scheme) return null;
  let end = i;
  while (end < s.length && end - i <= RICH_TEXT_LIMITS.maxUrlLength && URL_CHAR.test(s[end])) end++;
  if (end - i > RICH_TEXT_LIMITS.maxUrlLength) return null;
  // A link ends at whitespace, the end of the text or ASCII punctuation; a
  // zero-width or other hidden character inside a link makes it plain text.
  const after = s[end];
  if (after && after.charCodeAt(0) >= 0x80 && !WIDE_SPACE.test(after)) return null;
  let raw = s.slice(i, end);
  for (;;) {
    const last = raw[raw.length - 1];
    if (".,:;!?'*_~".includes(last)) raw = raw.slice(0, -1);
    else if (last === ")" && raw.split("(").length < raw.split(")").length) raw = raw.slice(0, -1);
    else break;
  }
  const valid = validateHref(raw);
  if (!valid) return null;
  return { start: i, end: i + raw.length, node: { type: "link", href: valid.href, text: raw, host: valid.host, labeled: false } };
}

function mention(s: string, i: number, targets: readonly MentionTarget[]): Token | null {
  if (!targets.length) return null;
  if (i > 0 && /[\p{L}\p{N}_@.]/u.test(s[i - 1])) return null;
  for (const target of targets) {
    if (!s.startsWith(target.name, i + 1)) continue;
    const end = i + 1 + target.name.length;
    if (end < s.length && WORD.test(String.fromCodePoint(s.codePointAt(end)!))) continue;
    return { start: i, end, node: { type: "mention", userId: target.userId, text: "@" + target.name } };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Plain text and the canonical outline

function inlineText(nodes: readonly RichInline[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
        case "code":
        case "mention":
          return node.text;
        case "break":
          return "\n";
        case "link":
          return node.labeled ? `${node.text} (${node.href})` : node.text;
        default:
          return inlineText(node.children);
      }
    })
    .join("");
}

/** The message as plain text, without markers (copy, previews, labels). */
export function richPlainText(doc: RichDocument): string {
  return doc.blocks
    .map((block) => {
      switch (block.type) {
        case "paragraph":
          return inlineText(block.children);
        case "quote":
          return inlineText(block.children)
            .split("\n")
            .map((line) => "> " + line)
            .join("\n");
        case "list":
          return block.items
            .map((item, index) => (block.ordered ? `${block.start + index}. ` : "• ") + inlineText(item))
            .join("\n");
        case "code_block":
          return block.text;
      }
    })
    .join("\n\n");
}

/** A message body as plain text for copy and share (no markers, real link targets). */
export function messagePlainText(body: string, options: ParseOptions = {}): string {
  return richPlainText(parseMessage(body, options));
}

/** A one-line preview of a message body, at most `max` characters. */
export function messagePreview(body: string, options: ParseOptions = {}, max = 100): string {
  const text = richPlainText(parseMessage(body, options)).replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

function outlineInline(nodes: readonly RichInline[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
          return JSON.stringify(node.text);
        case "break":
          return "break";
        case "code":
          return `code(${JSON.stringify(node.text)})`;
        case "mention":
          return `mention[${node.userId || "*"}](${JSON.stringify(node.text)})`;
        case "link":
          return `link[${node.href}](${JSON.stringify(node.text)}${node.labeled ? ` host[${node.host}]` : ""})`;
        default:
          return `${node.type}(${outlineInline(node.children)})`;
      }
    })
    .join(" ");
}

/**
 * The canonical structure of a document. Each platform walks its rendered
 * tree into the same notation, and the shared cases compare both with the
 * expected outline: equal outlines mean equal structure on web and native.
 */
export function richOutline(doc: RichDocument): string {
  return doc.blocks
    .map((block) => {
      switch (block.type) {
        case "paragraph":
        case "quote":
          return `${block.type}(${outlineInline(block.children)})`;
        case "list":
          return `${block.ordered ? `olist[${block.start}]` : "list"}(${block.items
            .map((item) => `item(${outlineInline(item)})`)
            .join(" ")})`;
        case "code_block":
          return `code_block(${JSON.stringify(block.text)})`;
      }
    })
    .join(" ");
}

// ---------------------------------------------------------------------------
// Composer formatting (T021.02, T021.04)

export type RichFormat =
  | "bold"
  | "italic"
  | "strike"
  | "code"
  | "code_block"
  | "quote"
  | "bullet"
  | "numbered"
  | "link";

/** Toolbar actions in display order, with their keyboard shortcut. */
export const RICH_FORMAT_ACTIONS: ReadonlyArray<{
  kind: RichFormat;
  label: string;
  /** Mod is Ctrl, or Command on Apple keyboards. */
  shortcut: string;
}> = [
  { kind: "bold", label: "Bold", shortcut: "Mod+B" },
  { kind: "italic", label: "Italic", shortcut: "Mod+I" },
  { kind: "strike", label: "Strikethrough", shortcut: "Mod+Shift+X" },
  { kind: "code", label: "Inline code", shortcut: "Mod+E" },
  { kind: "link", label: "Link", shortcut: "Mod+Shift+U" },
  { kind: "bullet", label: "Bulleted list", shortcut: "Mod+Shift+8" },
  { kind: "numbered", label: "Numbered list", shortcut: "Mod+Shift+7" },
  { kind: "quote", label: "Quote", shortcut: "Mod+Shift+9" },
  { kind: "code_block", label: "Code block", shortcut: "Mod+Shift+C" },
];

/** The shortcut as shown to a person (Ctrl+B or ⌘B). */
export function shortcutLabel(shortcut: string, apple: boolean): string {
  return apple ? shortcut.replace("Mod+", "⌘").replace("Shift+", "⇧") : shortcut.replace("Mod", "Ctrl");
}

/** The aria-keyshortcuts value for a shortcut. */
export function ariaShortcut(shortcut: string): string {
  const rest = shortcut.replace("Mod+", "");
  return `Control+${rest} Meta+${rest}`;
}

/** The formatting a key press asks for, or null. */
export function richShortcut(event: {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}): RichFormat | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  const key = event.code?.startsWith("Digit") ? event.code.slice(5) : event.code?.startsWith("Key") ? event.code.slice(3) : event.key.toUpperCase();
  const pressed = (event.shiftKey ? "Shift+" : "") + key;
  return RICH_FORMAT_ACTIONS.find((action) => action.shortcut === "Mod+" + pressed)?.kind ?? null;
}

const MARKERS: Partial<Record<RichFormat, string>> = { bold: "**", italic: "_", strike: "~~", code: "`" };
const PREFIXES: Partial<Record<RichFormat, RegExp>> = { quote: /^> ?/, bullet: /^[-*] +/, numbered: /^\d{1,9}[.)] +/ };

export interface FormattedText {
  body: string;
  start: number;
  end: number;
}

/** Applies or removes formatting around a selection, returning the new selection. */
export function applyRichFormat(body: string, start: number, end: number, kind: RichFormat): FormattedText {
  start = Math.max(0, Math.min(start, body.length));
  end = Math.max(start, Math.min(end, body.length));
  const marker = MARKERS[kind];
  if (marker) {
    // Keep surrounding spaces outside the markers, so the markers stay valid.
    while (start < end && /\s/.test(body[start])) start++;
    while (end > start && /\s/.test(body[end - 1])) end--;
    const before = body.slice(0, start);
    const after = body.slice(end);
    if (before.endsWith(marker) && after.startsWith(marker) && start < end)
      return {
        body: before.slice(0, -marker.length) + body.slice(start, end) + after.slice(marker.length),
        start: start - marker.length,
        end: end - marker.length,
      };
    return {
      body: before + marker + body.slice(start, end) + marker + after,
      start: start + marker.length,
      end: end + marker.length,
    };
  }
  if (kind === "link") {
    const selected = body.slice(start, end);
    if (selected && validateHref(selected)) {
      const text = `[link](${selected})`;
      return { body: body.slice(0, start) + text + body.slice(end), start: start + 1, end: start + 5 };
    }
    const label = selected || "text";
    const text = `[${label}](https://)`;
    const urlStart = start + label.length + 3;
    return { body: body.slice(0, start) + text + body.slice(end), start: urlStart, end: urlStart + 8 };
  }
  const lineStart = body.lastIndexOf("\n", start - 1) + 1;
  const nextBreak = body.indexOf("\n", end > start && body[end - 1] === "\n" ? end - 1 : end);
  const lineEnd = nextBreak < 0 ? body.length : nextBreak;
  const block = body.slice(lineStart, lineEnd);
  let replaced: string;
  if (kind === "code_block") {
    const fence = /^```[^\n]*\n([\s\S]*)\n```$/.exec(block);
    replaced = fence ? fence[1] : "```\n" + block + "\n```";
  } else {
    const prefix = PREFIXES[kind]!;
    const lines = block.split("\n");
    const all = lines.every((line) => prefix.test(line));
    replaced = lines
      .map((line, index) =>
        all
          ? line.replace(prefix, "")
          : (kind === "quote" ? "> " : kind === "bullet" ? "- " : `${index + 1}. `) +
            line.replace(PREFIXES.quote!, "").replace(PREFIXES.bullet!, "").replace(PREFIXES.numbered!, ""),
      )
      .join("\n");
  }
  const next = body.slice(0, lineStart) + replaced + body.slice(lineEnd);
  // The caret goes to the end of the formatted lines, or into a new empty
  // code block, so typing continues inside the formatting.
  const caret = kind === "code_block" && !block ? lineStart + 4 : lineStart + replaced.length;
  return { body: next, start: caret, end: caret };
}

/** Inserts text (an emoji) in place of a selection; returns the caret after it. */
export function insertAtSelection(body: string, start: number, end: number, text: string): FormattedText {
  start = Math.max(0, Math.min(start, body.length));
  end = Math.max(start, Math.min(end, body.length));
  const next = body.slice(0, start) + text + body.slice(end);
  return { body: next, start: start + text.length, end: start + text.length };
}
