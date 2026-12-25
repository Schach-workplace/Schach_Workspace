// @vitest-environment happy-dom
// U-COMP-03: only the changed field is sent, each error has its place, a wrong picture is stopped before sending, and
// Run now says the numbers of the server.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  companyChanges,
  companyFields,
  companyProblem,
  companyProblems,
  logoProblem,
  runWords,
  useCompany,
  useCompanyLogo,
  withNewest,
} from "./useCompany";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  upload: vi.fn(),
  pick: vi.fn(),
  authorize: vi.fn(),
  client: { endpoint: "https://work.example.test", generation: 1 } as Record<string, unknown>,
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: env.pick }));
vi.mock("expo-file-system", () => ({ File: class {}, Paths: { cache: { uri: "cache/" } } }));
vi.mock("../../client", () => ({ client: Object.assign(env.client, { request: env.request, appendFile: env.upload }) }));
vi.mock("../../capture", () => ({
  companyFileIntent: (_server: string, companyId: string) => ({ companyId }),
  authorizeCompanyLogoFile: env.authorize,
}));

const company = {
  id: "c 1", name: "North Works", slug: "north", industry: "Engineering", color: "#112233", // check-ui-ok: a colour of the test, not of a screen
  timezone: "Asia/Kolkata", currency: "INR", fiscalYearStartMonth: 4,
};
const refusal = (code: string, message: string) => Object.assign(new Error(message), { status: 409, code });

let w: any;
let root: Root;
let actions: { company: ReturnType<typeof useCompany>; logo: ReturnType<typeof useCompanyLogo> };
function Probe({ onRender }: { onRender: (value: typeof actions) => void }) {
  const value = { company: useCompany(w), logo: useCompanyLogo(w) };
  onRender(value);
  return null;
}
const show = () => act(async () => root.render(createElement(Probe, { onRender: (value) => { actions = value; } })));
async function during<T>(work: () => Promise<T>): Promise<T> {
  let result!: T;
  await act(async () => {
    result = await work();
  });
  return result;
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  env.request.mockResolvedValue({});
  env.client.generation = 1;
  w = {
    company: "c 1",
    foreground: true,
    policyEpoch: 1,
    session: { user: { id: "u" }, companies: [] },
    work: { me: { id: "u", role: "founder" }, people: [], company },
    reloadSession: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
  };
  root = createRoot(document.createElement("div"));
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
});

describe("the form", () => {
  const initial = companyFields(company);

  it("sends only what changed, and everything for a new company", () => {
    expect(companyChanges({ ...initial, industry: "Formwork" }, initial, false)).toEqual({ industry: "Formwork" });
    expect(companyChanges({ ...initial, name: " North Works " }, initial, false)).toEqual({});
    expect(companyChanges(initial, initial, true)).toEqual(initial);
  });

  it("has a text for each wrong field", () => {
    expect(companyProblems(initial)).toEqual({});
    expect(Object.keys(companyProblems({ ...initial, name: " ", slug: "North Works", color: "red" }))).toEqual([
      "name", "slug", "color",
    ]);
  });

  it("puts a used short name under its field and keeps other words of the server", () => {
    expect(companyProblem(refusal("invalid", "That company slug is already in use.")).field).toBe("slug");
    const locked = "Currency and financial-year start cannot change after a budget or expense has been recorded.";
    expect(companyProblem(refusal("invalid", locked))).toEqual({ text: locked });
    expect(companyProblem(null).text).toBe("The company details were not saved.");
  });

  it("keeps what was typed and takes the newest value for the rest", () => {
    const newest = { ...initial, name: "North Works Ltd", industry: "Steel" };
    expect(withNewest({ ...initial, industry: "Formwork" }, initial, newest)).toEqual({ ...newest, industry: "Formwork" });
  });
});

describe("saving", () => {
  const save = (more: object = {}) =>
    during(() => actions.company.save({ create: false, changes: { industry: "Formwork" }, onSaved: vi.fn(), ...more }));

  it("sends the changes, with the version when the server has one, and loads the new values", async () => {
    const onSaved = vi.fn();
    expect(await save({ onSaved })).toMatchObject({ state: "done" });
    expect(env.request).toHaveBeenLastCalledWith("/companies/c%201", "PATCH", { industry: "Formwork" });
    expect(onSaved).toHaveBeenCalledOnce();
    expect(w.reloadSession).toHaveBeenCalledOnce();
    expect(w.refresh).toHaveBeenCalledOnce();
    await save({ version: 3 });
    expect(env.request).toHaveBeenLastCalledWith("/companies/c%201", "PATCH", { industry: "Formwork", expectedVersion: 3 });
  });

  it("adds a company and stays in this one", async () => {
    await save({ create: true, changes: { name: "South" }, version: 3 });
    expect(env.request).toHaveBeenLastCalledWith("/companies", "POST", { name: "South" });
    expect(w.reloadSession).toHaveBeenCalledOnce();
    expect(w.refresh).not.toHaveBeenCalled();
  });

  it("is saved also when the new values do not load", async () => {
    w.reloadSession.mockRejectedValue(new Error("offline"));
    w.refresh.mockRejectedValue(new Error("offline"));
    expect(await save()).toMatchObject({ state: "done" });
  });

  it("loads the newest values after a change by another person", async () => {
    const onSaved = vi.fn();
    env.request.mockRejectedValue(refusal("version_conflict", "This record changed."));
    const outcome = await save({ version: 3, onSaved });
    expect(outcome.state).toBe("failed");
    expect(companyProblem(outcome.state === "failed" && outcome.error).text).toContain("Somebody else changed");
    expect(onSaved).not.toHaveBeenCalled();
    expect(w.refresh).toHaveBeenCalledOnce();
  });

  it("does one thing at a time, and tells nothing after the access changed", async () => {
    let answer = (_value: unknown) => {};
    env.request.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    let first!: Promise<{ state: string }>;
    await act(async () => { first = actions.company.runNow(); });
    expect(actions.company.busy).toBe(true);
    expect(await save()).toEqual({ state: "stopped" });
    expect(env.request).toHaveBeenCalledOnce();
    env.client.generation = 2;
    await act(async () => answer({ created: 1 }));
    expect(await first).toEqual({ state: "stopped" });
    expect(w.refresh).not.toHaveBeenCalled();
  });
});

it("runs the repeating tasks and says the numbers of the server", async () => {
  env.request.mockResolvedValue({ created: 2, reminders: 1 });
  const outcome = await during(() => actions.company.runNow());
  expect(env.request).toHaveBeenCalledWith("/companies/c%201/automations/run", "POST", {});
  expect(outcome.state === "done" && runWords(outcome.value)).toBe("2 tasks made, 1 reminder handled.");
  expect(runWords({})).toBe("0 tasks made, 0 reminders handled.");
});

describe("the logo", () => {
  const picked = (file: unknown) =>
    env.pick.mockResolvedValue({ canceled: false, assets: [{ name: "logo.png", uri: "x", file }] });

  it("stops a wrong picture before it is sent", async () => {
    expect(logoProblem(2 * 1024 * 1024)).toBe("");
    picked({ size: 2 * 1024 * 1024 + 1 });
    const outcome = await during(() => actions.logo.choose());
    expect(companyProblem(outcome.state === "failed" && outcome.error).text).toBe(
      "Choose a logo file of 2 MB or less.",
    );
    picked({ size: 0 });
    expect((await during(() => actions.logo.choose())).state).toBe("failed");
    expect(env.authorize).not.toHaveBeenCalled();
    expect(env.upload).not.toHaveBeenCalled();
  });

  it("checks the access again and sends the picture", async () => {
    const file = { size: 10 };
    picked(file);
    expect(await during(() => actions.logo.choose())).toMatchObject({ state: "done" });
    expect(env.authorize).toHaveBeenCalledWith({ companyId: "c 1" });
    expect(env.upload).toHaveBeenCalledWith("/companies/c%201/logo", file, "logo.png", "PUT");
    expect(w.refresh).toHaveBeenCalledOnce();
  });

  it("opens no files for a person who may not change the company", async () => {
    w = { ...w, work: { ...w.work, me: { id: "u", role: "member" } } };
    await show();
    expect(await during(() => actions.logo.choose())).toEqual({ state: "stopped" });
    expect(env.pick).not.toHaveBeenCalled();
  });
});
