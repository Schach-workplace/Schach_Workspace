// The help center stays true: every article fits the screens of the website and the app as they are now, a change of
// a screen is found, and people find the articles with their own words.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { HELP_ARTICLES, HELP_TOPICS, helpForPage, helpInTopic, searchHelp, stepParts } from "../../../../shared/help";
import type { HelpArticle } from "../../../../shared/help/types";

type Help = { topics: readonly { id: string }[]; articles: HelpArticle[]; sources: Record<string, object> };
type Check = {
  readHelp: () => Promise<Help>;
  checkHelp: (help: Help, seen?: object) => Promise<{ wrong: string[]; now: Record<string, object> }>;
  screenWords: (file: string, code?: string) => string[];
  isShown: (control: string, words: string[]) => boolean;
};
const script = path.join(__dirname, "../../../../scripts/help/check.mjs");
let check: Check;
let help: Help;
beforeAll(async () => {
  check = (await import(/* @vite-ignore */ pathToFileURL(script).href)) as Check;
  help = await check.readHelp();
}, 60_000);

describe("the check", () => {
  it("finds nothing wrong. If it does: read shared/help/README.md", async () => {
    expect((await check.checkHelp(help)).wrong).toEqual([]);
  }, 60_000);

  /** The article about planning a meeting, changed. */
  const changed = async (change: Partial<HelpArticle>, seen?: object) => {
    const articles = help.articles.map((one) => (one.id === "plan-a-meeting" ? { ...one, ...change } : one));
    return (await check.checkHelp({ ...help, articles }, seen)).wrong;
  };

  it("finds a control that is not on the screen, and a page that does not exist", async () => {
    const wrong = await changed({ web: { where: ["Calendar"], open: "nowhere", steps: ["Press **Plan it now please**."] } });
    expect(wrong).toContain('plan-a-meeting: "Plan it now please" is not on the screens of the web part');
    expect(wrong).toContain("plan-a-meeting: the page nowhere does not exist");
  }, 60_000);

  it("names the article when the words of its screen changed", async () => {
    const { now } = await check.checkHelp(help);
    const seen = { ...now, "plan-a-meeting": { ...now["plan-a-meeting"], app: "of before" } };
    const wrong = await changed({}, seen);
    expect(wrong).toHaveLength(1);
    expect(wrong[0]).toMatch(/^plan-a-meeting: the words of its app screens changed/);
  }, 60_000);

  it("finds a page of the menu without an article", async () => {
    const articles = help.articles.map((one) => (one.app?.open === "/kpis" ? { ...one, app: { ...one.app, open: undefined } } : one));
    expect((await check.checkHelp({ ...help, articles })).wrong).toContain("app page /kpis: no article opens it");
  }, 60_000);

  it("reads what people see, and not the code", () => {
    const words = check.screenWords(
      "One.tsx",
      'import x from "Some Module"; const a = <Button className="Big Red" label="Send now" title={`Send to ${name}`}>Schedule &amp; send</Button>;',
    );
    expect(words).toEqual(["Schedule & send", "Send now", "Send to …"]);
    expect(check.isShown("send now…", words)).toBe(true);
    expect(check.isShown("Send to Aditi", words)).toBe(true);
    expect(check.isShown("Send", words)).toBe(false);
  });
});

describe("the articles", () => {
  it("has every topic, on the website and in the app", () => {
    for (const { id } of HELP_TOPICS)
      for (const side of ["web", "app"] as const) expect(helpInTopic(id, side).length, id).toBeGreaterThan(0);
    // The list of the pages and the check read the same files
    expect(HELP_ARTICLES.map(({ id }) => id).sort()).toEqual(help.articles.map(({ id }) => id).sort());
  });

  it("puts what can be done here first", () => {
    for (const { id } of HELP_TOPICS) {
      const here = helpInTopic(id, "app").map(({ app }) => !!app);
      expect(here.lastIndexOf(true)).toBeLessThan(here.includes(false) ? here.indexOf(false) : Infinity);
    }
  });

  it("splits a step into words and controls", () => {
    expect(stepParts("Press **Schedule**.")).toEqual([
      { text: "Press ", control: false }, { text: "Schedule", control: true }, { text: ".", control: false },
    ]);
  });

  it("explains a page", () => {
    expect(helpForPage("/meetings", "app").map(({ id }) => id)).toContain("plan-a-meeting");
    expect(helpForPage("meetings", "web").map(({ id }) => id)).toContain("plan-a-meeting");
  });
});

describe("the search", () => {
  it("finds an article with the words of a question", () => {
    expect(searchHelp("How do I plan a meeting?", "app")[0]?.id).toBe("plan-a-meeting");
    expect(searchHelp("PLAN meeting", "web")[0]?.id).toBe("plan-a-meeting");
  });
  it("needs every word, and finds nothing for nothing", () => {
    expect(searchHelp("meeting zebra", "app")).toEqual([]);
    expect(searchHelp("  ", "app")).toEqual([]);
  });
});
