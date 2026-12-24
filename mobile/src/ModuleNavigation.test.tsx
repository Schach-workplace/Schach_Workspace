// @vitest-environment happy-dom
import More from "./app/(tabs)/more";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  work: { me: { role: "member" } } as { me: { role: string } } | null,
  foreground: true,
  company: "company",
  policyEpoch: 1,
  session: { user: { id: "fictional-user" }, companies: [{ id: "company", name: "Fictional Works" }] },
  push: vi.fn(),
}));
vi.mock("expo-router", () => ({
  router: { push: h.push, dismissTo: vi.fn() },
  useIsFocused: () => true,
}));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("./features/shell/WorkspaceProvider", () => ({ useWorkspace: () => h }));
vi.mock("./features/shell/useConnection", () => ({
  useConnection: () => ({ strip: null, retry: async () => {} }),
}));
vi.mock("./features/shell/PageFrame", () => ({
  PageFrame: ({ children }: any) => createElement("main", {}, children),
}));
vi.mock("./ui/Screen", () => ({ Screen: ({ children }: any) => createElement("main", {}, children) }));
vi.mock("./features/shell/SwitchCompanySheet", () => ({ SwitchCompanySheet: () => null }));
vi.mock("./features/more/SignOutSheet", () => ({ SignOutSheet: () => null }));
vi.mock("./ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
let cleanup = async () => {};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(h, {
    work: { me: { role: "member" } },
    foreground: true,
    company: "company",
    policyEpoch: 1,
    session: { user: { id: "fictional-user" }, companies: [{ id: "company", name: "Fictional Works" }] },
  });
  h.push.mockReset();
});
afterEach(async () => cleanup());
async function render() {
  const c = document.createElement("div");
  document.body.appendChild(c);
  const r = createRoot(c);
  const update = async () => act(async () => r.render(createElement(More)));
  cleanup = async () => {
    await act(async () => r.unmount());
    c.remove();
  };
  await update();
  const press = async (label: string) =>
    act(async () =>
      (c.querySelector(`[aria-label="${label}"]`) as HTMLElement).click(),
    );
  const search = async (value: string) =>
    act(async () => {
      const input = c.querySelector(
        '[aria-label="Find a page"]',
      ) as HTMLInputElement;
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  return { c, update, press, search };
}
it("retains every existing destination and makes calendar/workload findable with company-qualified routes", async () => {
  const { c, press, search } = await render();
  // The words that a person typed in the old menu, the name now, and the page
  for (const [words, title, path] of [
    ["Finance", "Finance", "/finance"],
    ["department", "People", "/people"],
    ["Planning", "Planning", "/planning"],
    ["Goals", "Goals", "/goals"],
    ["Development", "Development", "/growth"],
    ["Knowledge", "Knowledge", "/knowledge"],
    ["Connect", "Chat", "/(tabs)/chats"],
    ["My tasks", "My tasks", "/(tabs)/my-work"],
    ["All tasks", "All tasks", "/(tabs)/work"],
    ["Projects", "Projects", "/(tabs)/project-list"],
    ["Inbox", "Inbox", "/(tabs)/inbox"],
    ["Calls", "Calls", "/calls"],
    ["Company settings", "Company settings", "/company-settings"],
    ["Reports", "Reports", "/reports"],
    ["Team requests", "Team requests", "/team-requests"],
    // D-ACCT-01: this name opens the tasks to review. The old page has a name of its own
    ["Requests to review", "Requests to review", "/task/review-list"],
    ["Requests to review", "Requests from chat", "/requests"],
    ["Calendar", "Calendar", "/calendar"],
    ["Workload", "Workload", "/workload"],
  ]) {
    await search(words);
    expect(c.querySelector(`[aria-label="${title}"]`)).not.toBeNull();
    await press(title);
    expect(h.push).toHaveBeenLastCalledWith({
      pathname: path,
      params: { company: "company" },
    });
  }
  await search("Local assistance history");
  await press("AI history");
  expect(h.push).toHaveBeenLastCalledWith({
    pathname: "/intelligence/[id]",
    params: { company: "company", id: "history" },
  });
  await search("Account");
  await press("My account");
  expect(h.push).toHaveBeenLastCalledWith("/account");
});
it("opens every tile with the page of its name", async () => {
  h.work = { me: { role: "manager" } }; // a member has no KPIs
  const { press } = await render();
  for (const [title, path] of [
    ["Meetings", "/meetings"],
    ["Calls on this phone", "/call-setup"],
    ["KPIs", "/kpis"],
    ["Notifications", "/notification-settings"],
  ]) {
    await press(title);
    expect(h.push).toHaveBeenLastCalledWith({ pathname: path, params: { company: "company" } });
  }
});
it("finds modules by purpose or group and recovers from an empty search", async () => {
  const { c, search, press } = await render();
  await search("capacity");
  expect(c.querySelector('[aria-label="Workload"]')).not.toBeNull();
  expect(c.querySelector('[aria-label="Finance"]')).toBeNull();
  await search("workspace");
  expect(c.querySelector('[aria-label="Calendar"]')).not.toBeNull();
  await search("no-such-fictional-module");
  expect(c.textContent).toContain("No page found");
  await press("Clear search");
  expect(c.querySelector('[aria-label="Finance"]')).not.toBeNull();
});
// The group tabs of the old menu are three section titles now (G-ACCT-C04)
it("has a title for each section and needs every word of the search", async () => {
  const { c, search } = await render();
  const titles = () => [...c.querySelectorAll('[role="heading"], h1, h2')].map((one) => one.textContent);
  expect(titles()).toEqual(["My work", "Company", "Settings"]);
  await search("personal");
  expect(titles()).toEqual(["Settings"]);
  expect(c.querySelector('[aria-label="My account"]')).not.toBeNull();
  expect(c.querySelector('[aria-label="Finance"]')).toBeNull();
  await search("personal capacity");
  expect(c.textContent).toContain("No page found");
  await search("capacity workload");
  expect(c.querySelector('[aria-label="Workload"]')).not.toBeNull();
  expect(c.querySelector('[aria-label="Finance"]')).toBeNull();
});
it("preserves role-based discovery and does not infer authority from missing work", async () => {
  h.work = { me: { role: "viewer" } };
  const { c, update } = await render();
  expect(c.querySelector('[aria-label="Finance"]')).toBeNull();
  expect(c.querySelector('[aria-label="Overview"]')).not.toBeNull();
  h.work = { me: { role: "member" } };
  await update();
  expect(c.querySelector('[aria-label="Finance"]')).not.toBeNull();
  expect(c.querySelector('[aria-label="Overview"]')).toBeNull();
  h.work = null;
  await update();
  for (const title of ["Finance", "People", "Overview", "Reports"])
    expect(c.querySelector(`[aria-label="${title}"]`)).toBeNull();
  expect(c.querySelector('[aria-label="My account"]')).not.toBeNull();
  expect(c.querySelector('[aria-label="AI history"]')).not.toBeNull();
});
it.each(["company", "actor", "policy"])(
  "resets directory search after a %s change",
  async (change) => {
    const { c, search, update, press } = await render();
    await search("capacity");
    if (change === "company") h.company = "next-company";
    if (change === "actor") h.session = { ...h.session, user: { id: "next-user" } };
    if (change === "policy") h.policyEpoch++;
    await update();
    expect(
      (c.querySelector('[aria-label="Find a page"]') as HTMLInputElement)
        .value,
    ).toBe("");
    await press("Finance");
    expect(h.push).toHaveBeenLastCalledWith({
      pathname: "/finance",
      params: { company: h.company },
    });
  },
);
