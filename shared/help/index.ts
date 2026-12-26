// The articles of the help center, and how a person finds one. Used by the website and the app.
import { callsHelp } from "./topics/calls";
import { chatHelp } from "./topics/chat";
import { financeHelp } from "./topics/finance";
import { goalsHelp } from "./topics/goals";
import { knowledgeHelp } from "./topics/knowledge";
import { meetingsHelp } from "./topics/meetings";
import { peopleHelp } from "./topics/people";
import { problemsHelp } from "./topics/problems";
import { projectsHelp } from "./topics/projects";
import { requestsHelp } from "./topics/requests";
import { settingsHelp } from "./topics/settings";
import { startHelp } from "./topics/start";
import { tasksHelp } from "./topics/tasks";
import { HELP_TOPICS, type HelpArticle, type HelpTopicId, type HelpWay } from "./types";

export { HELP_TOPICS };
export type { HelpArticle, HelpTopicId, HelpWay };
export type HelpSide = "web" | "app";

export const HELP_ARTICLES: readonly HelpArticle[] = [
  ...startHelp, ...tasksHelp, ...projectsHelp, ...chatHelp, ...callsHelp, ...meetingsHelp, ...requestsHelp,
  ...financeHelp, ...goalsHelp, ...peopleHelp, ...knowledgeHelp, ...settingsHelp, ...problemsHelp,
];

export const helpArticle = (id: string) => HELP_ARTICLES.find((one) => one.id === id);
export const helpTopic = (id: string) => HELP_TOPICS.find((one) => one.id === id);

/** First what can be done here, then what can only be done on the other side. */
export const helpInTopic = (topic: string, side: HelpSide) => {
  const all = HELP_ARTICLES.filter((one) => one.topic === topic);
  return [...all.filter((one) => one[side]), ...all.filter((one) => !one[side])];
};

export const relatedHelp = ({ related = [] }: HelpArticle) =>
  related.map(helpArticle).filter((one): one is HelpArticle => !!one);

/** The articles that explain a page: a View of the website, or a page of the app. */
export const helpForPage = (page: string, side: HelpSide) => HELP_ARTICLES.filter((one) => one[side]?.open === page);

export type StepPart = { text: string; control: boolean };
/** "Press **Schedule**." becomes "Press ", the control "Schedule" and ".". */
export const stepParts = (step: string): StepPart[] =>
  step
    .split("**")
    .map((text, at) => ({ text, control: at % 2 === 1 }))
    .filter(({ text }) => text);
export const stepWords = (step: string) => step.replaceAll("**", "");

const plain = (words: string) => words.toLocaleLowerCase().replaceAll("**", "");
/** Words that say nothing about what somebody looks for: "how do I add a photo" is a search for "add photo". */
const SMALL = new Set(
  "a an the i we my me to do does can could is are how what where when why which in on of for with and or it this that".split(" "),
);

/** Every word must be somewhere in the article. The title counts most, then the other names, then the text. */
export function searchHelp(query: string, side: HelpSide): HelpArticle[] {
  const all = plain(query).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const asked = all.filter((word) => !SMALL.has(word));
  const words = asked.length ? asked : all;
  if (!words.length) return [];
  return HELP_ARTICLES.map((article, at) => {
    const title = plain(article.title);
    const names = plain((article.words ?? []).join(" "));
    const ways = [article.web, article.app].flatMap((way) => (way ? [...way.where, ...way.steps] : []));
    const text = plain(
      [
        article.summary, article.who ?? "", ...ways, ...(article.tips ?? []),
        ...(article.problems ?? []).flatMap(({ problem, answer }) => [problem, answer]),
      ].join(" "),
    );
    let points = 0;
    for (const word of words) {
      const found = title.includes(word) ? 9 : names.includes(word) ? 5 : text.includes(word) ? 1 : 0;
      if (!found) return { article, at, points: 0 };
      points += found;
    }
    return { article, at, points: article[side] ? points : points / 2 };
  })
    .filter(({ points }) => points > 0)
    .sort((a, b) => b.points - a.points || a.at - b.at)
    .map(({ article }) => article);
}
