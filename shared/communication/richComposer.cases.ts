// Connect 2.0 T021.02–T021.04: shared composer, emoji, message link and
// capability cases, run by the web and native clients.
import type * as RichText from "./richText";
import type * as Emoji from "./emoji";
import type * as MessageLink from "./messageLink";
import type * as Capabilities from "./messageCapabilities";

export function registerRichComposerCases(
  it: any,
  expect: any,
  modules: {
    richText: typeof RichText;
    emoji: typeof Emoji;
    messageLink: typeof MessageLink;
    capabilities: typeof Capabilities;
  },
) {
  const { applyRichFormat, richShortcut, insertAtSelection, messagePreview, messageMentionTargets, RICH_FORMAT_ACTIONS } =
    modules.richText;

  it("wraps a selection in markers and toggles them off again", () => {
    const bold = applyRichFormat("make this bold", 10, 14, "bold");
    expect(bold).toEqual({ body: "make this **bold**", start: 12, end: 16 });
    expect(applyRichFormat(bold.body, bold.start, bold.end, "bold")).toEqual({
      body: "make this bold",
      start: 10,
      end: 14,
    });
    // Surrounding spaces stay outside the markers, so the markers stay valid.
    expect(applyRichFormat("a word here", 1, 7, "italic").body).toBe("a _word_ here");
    // An empty selection inserts a pair and puts the caret inside.
    expect(applyRichFormat("ab", 1, 1, "code")).toEqual({ body: "a``b", start: 2, end: 2 });
    expect(applyRichFormat("x", 0, 1, "strike").body).toBe("~~x~~");
  });

  it("prefixes and unprefixes whole lines for lists and quotes", () => {
    const listed = applyRichFormat("one\ntwo", 0, 7, "bullet");
    expect(listed.body).toBe("- one\n- two");
    expect(applyRichFormat(listed.body, 0, listed.body.length, "bullet").body).toBe("one\ntwo");
    expect(applyRichFormat("one\ntwo", 0, 7, "numbered").body).toBe("1. one\n2. two");
    expect(applyRichFormat("- one", 0, 5, "quote").body).toBe("> one");
    expect(applyRichFormat("intro\nquoted", 8, 8, "quote").body).toBe("intro\n> quoted");
    const block = applyRichFormat("", 0, 0, "code_block");
    expect(block).toEqual({ body: "```\n\n```", start: 4, end: 4 });
    expect(applyRichFormat("```\nx\n```", 0, 9, "code_block").body).toBe("x");
  });

  it("builds links with the URL selected for typing", () => {
    const empty = applyRichFormat("see ", 4, 4, "link");
    expect(empty.body).toBe("see [text](https://)");
    expect(empty.body.slice(empty.start, empty.end)).toBe("https://");
    const url = applyRichFormat("https://example.com", 0, 19, "link");
    expect(url.body).toBe("[link](https://example.com)");
    expect(url.body.slice(url.start, url.end)).toBe("link");
  });

  it("maps keyboard shortcuts on every layout to the same formatting", () => {
    expect(richShortcut({ key: "b", code: "KeyB", ctrlKey: true })).toBe("bold");
    expect(richShortcut({ key: "b", code: "KeyB", metaKey: true })).toBe("bold");
    expect(richShortcut({ key: "i", ctrlKey: true })).toBe("italic");
    expect(richShortcut({ key: "X", code: "KeyX", ctrlKey: true, shiftKey: true })).toBe("strike");
    expect(richShortcut({ key: "&", code: "Digit7", ctrlKey: true, shiftKey: true })).toBe("numbered");
    expect(richShortcut({ key: "*", code: "Digit8", metaKey: true, shiftKey: true })).toBe("bullet");
    expect(richShortcut({ key: "b", code: "KeyB" })).toBeNull();
    expect(richShortcut({ key: "b", code: "KeyB", ctrlKey: true, altKey: true })).toBeNull();
    // Ctrl+K stays the global search shortcut.
    expect(richShortcut({ key: "k", code: "KeyK", ctrlKey: true })).toBeNull();
    expect(new Set(RICH_FORMAT_ACTIONS.map((a) => a.shortcut)).size).toBe(RICH_FORMAT_ACTIONS.length);
  });

  it("inserts emoji at the selection", () => {
    expect(insertAtSelection("hi there", 3, 8, "👋")).toEqual({ body: "hi 👋", start: 5, end: 5 });
    const { searchEmoji, emojiLabel, emojiGridMove, COMPOSER_EMOJI } = modules.emoji;
    expect(searchEmoji("thumbs").map((e) => e.emoji)).toEqual(["👍", "👎"]);
    expect(searchEmoji("").length).toBe(COMPOSER_EMOJI.reduce((n, g) => n + g.items.length, 0));
    expect(emojiLabel({ emoji: "🎉", name: "Party popper" })).toBe("Insert Party popper 🎉");
    const all = searchEmoji("").map((e) => e.emoji);
    expect(new Set(all).size).toBe(all.length);
    expect(emojiGridMove(0, 20, 8, "ArrowDown")).toBe(8);
    expect(emojiGridMove(19, 20, 8, "ArrowRight")).toBe(19);
    expect(emojiGridMove(5, 20, 8, "End")).toBe(19);
    expect(emojiGridMove(5, 20, 8, "Enter")).toBeNull();
  });

  it("previews and mention targets use only verified people", () => {
    expect(messagePreview("**Ship** it: https://example.com/x", { format: "connect.rich.v1" })).toBe(
      "Ship it: https://example.com/x",
    );
    expect(messagePreview("**Ship** it", {})).toBe("**Ship** it");
    expect(messagePreview("a".repeat(150), {}, 10)).toBe("aaaaaaaaa…");
    expect(
      messageMentionTargets({ mentionIds: ["u1", "ghost"], mentionAll: true }, { u1: "Ada", u2: "Bob" }),
    ).toEqual([
      { userId: "u1", name: "Ada" },
      { userId: "", name: "everyone" },
    ]);
  });

  it("copies and shares the plain text with real link targets, not markers", () => {
    const { messagePlainText } = modules.richText;
    expect(
      messagePlainText("**Ship** _it_ to @Ada: [the plan](https://docs.example.com/p)\n\n- one\n- two", {
        format: "connect.rich.v1",
        mentions: [{ userId: "u1", name: "Ada" }],
      }),
    ).toBe("Ship it to @Ada: the plan (https://docs.example.com/p)\n\n\u2022 one\n\u2022 two");
    // Hidden controls are removed; legacy text keeps its characters otherwise.
    expect(messagePlainText("invoice\u202Egnp.exe **x**", {})).toBe("invoicegnp.exe **x**");
  });

  it("builds and strictly parses message links that carry only IDs", () => {
    const { messageLink, parseMessageLink } = modules.messageLink;
    const target = { companyId: "co_1", conversationId: "conv_2", messageId: "msg_3" };
    const link = messageLink("https://work.example/", target);
    expect(link).toBe("https://work.example/#connect?company=co_1&conversation=conv_2&message=msg_3");
    expect(parseMessageLink(link, "https://work.example")).toEqual(target);
    // Older mention links without a company still open.
    expect(parseMessageLink("https://work.example/#connect?conversation=c&message=m", "https://work.example")).toEqual({
      conversationId: "c",
      messageId: "m",
    });
    for (const bad of [
      "https://other.example/#connect?conversation=c&message=m",
      "https://work.example@evil.example/#connect?conversation=c&message=m",
      "https://work.example/#connect?conversation=c&message=m&next=javascript:alert(1)",
      "https://work.example/#connect?conversation=c&conversation=d&message=m",
      "https://work.example/#connect?conversation=c%27&message=m",
      "https://work.example/#connect?conversation=c",
      "javascript:alert(1)",
    ])
      expect([bad, parseMessageLink(bad, "https://work.example")]).toEqual([bad, null]);
    expect(messageLink("javascript:alert(1)", target)).toBe("");
    expect(messageLink("https://work.example", { ...target, messageId: "x\"><script>" })).toBe("");
  });

  it("sends a rich format only after the server advertised it", () => {
    const { parseMessageCapabilities, composerFormat, capabilitiesPath } = modules.capabilities;
    expect(capabilitiesPath("co 1")).toBe("/companies/co%201/connect/v2/capabilities");
    expect(composerFormat(null)).toBeUndefined();
    expect(composerFormat(parseMessageCapabilities({}))).toBeUndefined();
    expect(composerFormat(parseMessageCapabilities({ messageFormats: ["connect.rich.v9"] }))).toBeUndefined();
    expect(composerFormat(parseMessageCapabilities({ messageFormats: ["connect.rich.v1"] }))).toBe("connect.rich.v1");
    expect(parseMessageCapabilities("not json").messageFormats).toEqual([]);
  });

  it("reads the release cohort decision additively (T056)", () => {
    const { parseMessageCapabilities, composerFormat } = modules.capabilities;
    const formats = { messageFormats: ["connect.rich.v1"] };
    // An older server sends nothing; a malformed answer counts as nothing.
    expect(parseMessageCapabilities(formats)).toEqual(formats);
    for (const release of [null, true, {}, { cohort: "connect_2_0" }, { cohort: "connect_2_0", enabled: "yes" }])
      expect(parseMessageCapabilities({ ...formats, release })).toEqual(formats);
    const off = parseMessageCapabilities({ ...formats, release: { cohort: "connect_2_0", enabled: false, enforced: true } });
    expect(off.release).toEqual({ cohort: "connect_2_0", enabled: false, enforced: true });
    // Leaving the cohort does not change what the composer may send.
    expect(composerFormat(off)).toBe("connect.rich.v1");
  });
}
