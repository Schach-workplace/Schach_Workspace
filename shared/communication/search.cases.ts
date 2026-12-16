// Connect 2.0 T023: shared search cases, run by the web and native suites
// against the same implementation. The golden words tie the client word rule
// to the server index (backend/platform/communication_search_test.go reads
// the same golden file).
import golden from "./search.golden.json";
import { RICH_TEXT_CORPUS, corpusBody } from "./richText.cases";

type Search = typeof import("./search");

export function registerSearchCases(it: any, expect: any, search: Search) {
  const {
    searchTokens,
    searchTerms,
    messageSearchWords,
    parseSearchQuery,
    messageSearchQuery,
    messageSearchParams,
    directorySearchParams,
    resolveByName,
    highlightSegments,
    searchSnippet,
    mergeSearchPage,
    searchRestartRequired,
    rememberSearch,
    recentSearches,
    recentSearchKey,
    clearRecentSearches,
    localDayStart,
  } = search;

  it("splits words like the server: letters, marks and digits, lowercased", () => {
    expect(searchTokens("Quarterly Budget, v2!")).toEqual(["quarterly", "budget", "v2"]);
    expect(searchTokens("snake_case e-mail don't")).toEqual(["snake", "case", "e", "mail", "don", "t"]);
    expect(searchTokens("Über straße 東京 ١٢٣")).toEqual(["über", "straße", "東京", "١٢٣"]);
    expect(searchTokens("a".repeat(130))[0]).toHaveLength(100);
    expect(searchTerms("Budget budget BUDGET plan")).toEqual(["budget", "plan"]);
  });

  it("indexes the words of messagePlainText for the whole T021 corpus (server parity golden)", () => {
    const words = (golden as { words: Record<string, string> }).words;
    let checked = 0;
    for (const c of RICH_TEXT_CORPUS) {
      if (c.repeat || c.prefix) continue;
      expect([c.name, messageSearchWords(corpusBody(c), c.format)]).toEqual([c.name, words[c.name]]);
      checked++;
    }
    expect(checked).toBe(Object.keys(words).length);
    expect(checked).toBeGreaterThanOrEqual(50);
  });

  it("never indexes markup: markers and fence languages are not words", () => {
    expect(messageSearchWords("**Pulsar** deploy\n```yaml\nkey: value\n```", "connect.rich.v1")).toBe("pulsar deploy key value");
    expect(messageSearchWords("<b>x</b>", "")).toBe("b x b");
  });

  it("parses inline filters and keeps the rest as words", () => {
    const parsed = parseSearchQuery('budget from:@Ana in:#launch has:file after:2026-01-31 "Q3 plan"');
    expect(parsed).toMatchObject({ text: "budget Q3 plan", terms: ["budget", "q3", "plan"], from: "Ana", in: "launch", hasFile: true, after: "2026-01-31", problems: [] });
    expect(parseSearchQuery('from:"Ana Lima" notes').from).toBe("Ana Lima");
    expect(parseSearchQuery("https://example.com/x").text).toBe("https://example.com/x");
    expect(parseSearchQuery("has:file").problems).toEqual([]);
    expect(parseSearchQuery("   ").problems).toEqual(["Enter words to search for or choose a filter."]);
    expect(parseSearchQuery("on:2026-02-30").problems[0]).toMatch(/date like/);
    expect(parseSearchQuery("has:pictures x").problems[0]).toMatch(/has:file/);
    expect(parseSearchQuery("a b c d e f g h i").problems).toEqual(["Search for at most 8 words at a time."]);
    expect(parseSearchQuery("x".repeat(201)).problems).toContain("Search text can have at most 200 characters.");
  });

  it("builds requests with local-day bounds and capped page sizes", () => {
    const query = messageSearchQuery(parseSearchQuery("budget on:2026-03-10 has:file"), { senderId: "u1", roomId: "r1" });
    expect(query.from).toBe(localDayStart("2026-03-10"));
    expect(query.to).toBe(localDayStart("2026-03-11"));
    expect(new Date(query.from!).getDate()).toBe(10);
    const params = new URLSearchParams(messageSearchParams({ ...query, limit: 500, cursor: "c2s.a.b" }));
    expect(Object.fromEntries(params)).toEqual({
      q: "budget",
      sender: "u1",
      room: "r1",
      from: query.from,
      to: query.to,
      hasFile: "true",
      limit: "50",
      cursor: "c2s.a.b",
    });
    const after = messageSearchQuery(parseSearchQuery("x after:2026-03-10 before:2026-03-20"));
    expect([after.from, after.to]).toEqual([localDayStart("2026-03-11"), localDayStart("2026-03-20")]);
    expect(directorySearchParams("  launch ", "c", 0)).toBe("q=launch&cursor=c");
    expect(directorySearchParams("")).toBe("");
  });

  it("resolves typed names only when they are unambiguous", () => {
    const people = [
      { id: "1", name: "Ana Lima" },
      { id: "2", name: "Ana Souza" },
      { id: "3", name: "Bob" },
    ];
    const name = (p: { name: string }) => p.name;
    expect(resolveByName("bob", people, name)?.id).toBe("3");
    expect(resolveByName("ana", people, name)).toBeUndefined();
    expect(resolveByName("Ana L", people, name)?.id).toBe("1");
    expect(resolveByName("zed", people, name)).toBeUndefined();
    expect(resolveByName("", people, name)).toBeUndefined();
  });

  it("highlights word prefixes as text segments that rebuild the input", () => {
    const text = "Budgeting the budget: <b>BUDGET</b> & a plan";
    const segments = highlightSegments(text, ["budget", "a"]);
    expect(segments.map((s: { text: string }) => s.text).join("")).toBe(text);
    expect(segments.filter((s: { match: boolean }) => s.match).map((s: { text: string }) => s.text)).toEqual(["Budget", "budget", "BUDGET", "a"]);
    // Markup in the text stays text: segments carry no HTML.
    expect(segments.some((s: { text: string; match: boolean }) => !s.match && s.text.includes("<b>"))).toBe(true);
    expect(highlightSegments("nothing here", [])).toEqual([{ text: "nothing here", match: false }]);
    expect(highlightSegments("", ["x"])).toEqual([]);
    // One-character terms match whole words only.
    expect(highlightSegments("a ab", ["a"]).filter((s: { match: boolean }) => s.match)).toEqual([{ text: "a", match: true }]);
  });

  it("builds plain-text snippets around the first match, never markup", () => {
    const body = "**Intro** " + "filler words ".repeat(30) + "the _secret_ zephyr plan " + "tail ".repeat(30);
    const snippet = searchSnippet(body, "connect.rich.v1", ["zephyr"]);
    const text = snippet.segments.map((s: { text: string }) => s.text).join("");
    expect(text.length).toBeLessThanOrEqual(160);
    expect(text).toContain("secret zephyr plan");
    expect(text).not.toMatch(/[*_]/);
    expect(snippet.clippedStart && snippet.clippedEnd).toBe(true);
    expect(snippet.segments.find((s: { match: boolean }) => s.match)?.text).toBe("zephyr");
    const short = searchSnippet("A [label](https://example.com) and `code`", "connect.rich.v1", ["label"]);
    expect(short.segments.map((s: { text: string }) => s.text).join("")).toBe("A label (https://example.com) and code");
    expect(short.clippedStart || short.clippedEnd).toBe(false);
    // Legacy plain text keeps its characters.
    expect(searchSnippet("**not bold** zephyr", undefined, ["zephyr"]).segments.map((s: { text: string }) => s.text).join("")).toBe("**not bold** zephyr");
  });

  it("merges pages without repeating a result and recognizes a restart", () => {
    expect(mergeSearchPage([{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }]).map((x: { id: string }) => x.id)).toEqual(["a", "b", "c"]);
    expect(searchRestartRequired({ status: 409 })).toBe(true);
    expect(searchRestartRequired({ code: "refetch_required" })).toBe(true);
    expect(searchRestartRequired({ status: 404 })).toBe(false);
    expect(searchRestartRequired(null)).toBe(false);
  });

  it("keeps recent searches per company and user, newest first, bounded", () => {
    clearRecentSearches();
    const a = recentSearchKey({ companyId: "c1", userId: "u1" });
    const b = recentSearchKey({ companyId: "c2", userId: "u1" });
    for (let i = 0; i < 10; i++) rememberSearch(a, "query " + i);
    rememberSearch(a, "query 5");
    expect(recentSearches(a)[0]).toBe("query 5");
    expect(recentSearches(a)).toHaveLength(8);
    expect(recentSearches(b)).toEqual([]);
    rememberSearch(a, "   ");
    expect(recentSearches(a)).toHaveLength(8);
    clearRecentSearches();
    expect(recentSearches(a)).toEqual([]);
  });
}
