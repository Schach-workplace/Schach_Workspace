// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { helpArticle, helpTopic, type HelpArticle } from "../../../../shared/help";
import { HelpArticleScreen } from "./HelpArticleScreen";
import { HelpScreen } from "./HelpScreen";
import { HelpTopicScreen } from "./HelpTopicScreen";

const env = vi.hoisted(() => ({ w: {} as Record<string, unknown>, router: { push: vi.fn() } }));
vi.mock("expo-router", () => ({ router: env.router }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ title, always, children }: { title: string; always?: boolean; children: ReactNode }) => (
    <main aria-label={title} data-always={String(always)}>{children}</main>
  ),
}));
vi.mock("../../ui/icons", () => ({ icons: new Proxy({}, { get: () => () => null }) }));
vi.mock("../../ui/useMotion", () => ({ useTextSize: () => ({ scale: 1, large: false }), useReduceMotion: () => true }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return { ...web, Platform: { ...web.Platform, OS: "android" } };
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.router.push.mockReset();
  env.w = { company: "c", foreground: true, work: { me: { role: "founder" } }, session: { companies: [{ id: "c" }] } };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const show = (page: ReactNode) => act(async () => root.render(page));
const press = (id: string) => act(async () => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());
const type = (value: string) =>
  act(async () => {
    const field = host.querySelector("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const meeting = helpArticle("plan-a-meeting")!;

it("shows the topics, and opens one", async () => {
  await show(<HelpScreen />);
  expect(host.querySelector("main")!.dataset.always).toBe("true");
  expect(host.querySelectorAll('[data-testid^="help-topic-"]')).toHaveLength(13);
  await press("help-topic-meetings");
  expect(env.router.push).toHaveBeenCalledWith({ pathname: "/help/topic", params: { topic: "meetings" } });
});

it("finds an article and opens it", async () => {
  await show(<HelpScreen />);
  await type("plan meeting");
  expect(host.querySelector('[data-testid="help-topic-meetings"]')).toBeNull();
  await press("help-plan-a-meeting");
  expect(env.router.push).toHaveBeenCalledWith({ pathname: "/help/[id]", params: { id: "plan-a-meeting" } });
  await type("zebra");
  expect(host.textContent).toContain("No answer found");
});

it("lists the articles of a topic", async () => {
  await show(<HelpTopicScreen topic={helpTopic("meetings")!} />);
  expect(host.textContent).toContain(meeting.title);
});

it("shows the way, the steps for this phone, and opens the page", async () => {
  await show(<HelpArticleScreen article={meeting} />);
  expect(host.textContent).toContain(meeting.app!.where.join("  ›  "));
  expect(host.querySelectorAll('[aria-label^="Step "]')).toHaveLength(meeting.app!.steps.length);
  expect(host.textContent).not.toContain("**");
  await press("help-open");
  expect(env.router.push).toHaveBeenCalledWith({ pathname: "/meetings", params: { company: "c" } });
});

it("offers no page that this person does not have, or that cannot open now", async () => {
  const kpis: HelpArticle = { ...meeting, app: { ...meeting.app!, open: "/kpis" } };
  const open = () => host.querySelector('[data-testid="help-open"]');
  await show(<HelpArticleScreen article={kpis} />);
  expect(open()).not.toBeNull();
  env.w = { ...env.w, work: { me: { role: "member" } } };
  await show(<HelpArticleScreen article={{ ...kpis }} />);
  expect(open()).toBeNull();
  env.w = { ...env.w, foreground: false };
  await show(<HelpArticleScreen article={{ ...meeting }} />);
  expect(open()).toBeNull();
  // The article itself also shows without internet
  expect(host.textContent).toContain(meeting.summary);
});

it("says when something is only possible on the website, and shows how", async () => {
  await show(<HelpArticleScreen article={{ ...meeting, app: undefined }} />);
  expect(host.textContent).toContain("You do this on the website, not in the app.");
  expect(host.querySelectorAll('[aria-label^="Step "]')).toHaveLength(meeting.web!.steps.length);
});
