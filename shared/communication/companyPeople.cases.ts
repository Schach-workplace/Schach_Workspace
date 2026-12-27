// Shared by the website and the app: both run these cases.
import { clearCompanyPeople, companyPeople, everybody, readCompanyPeople } from "./companyPeople";

const page = (ids: readonly string[], nextCursor?: string) => ({
  people: ids.map((id) => ({ id, name: `Name ${id}`, title: `Job ${id}` })),
  ...(nextCursor ? { nextCursor } : {}),
});

type It = (name: string, run: () => Promise<void> | void) => void;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Expect = (value: unknown) => any;

/** Counts and keeps the paths that were asked for. */
function server(answer: (path: string) => unknown) {
  const asked: string[] = [];
  return { asked, get: async (path: string) => (asked.push(path), answer(path)) };
}

export function registerCompanyPeopleCases(test: It, expect: Expect) {
  const it: It = (name, run) =>
    test(name, async () => {
      clearCompanyPeople();
      await run();
    });

  it("reads all pages of the directory", async () => {
    const { asked, get } = server((path) => (path.includes("cursor=two") ? page(["c"]) : page(["a", "b"], "two")));
    expect((await readCompanyPeople(get, "c 1")).map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(asked[0]).toBe("/companies/c%201/connect/v2/search/people?limit=50");
  });

  it("does not ask for the same page for ever, and does not take half a list for the whole", async () => {
    await expect(readCompanyPeople(async () => page(["a"], "same"), "c1")).rejects.toThrow();
    await expect(readCompanyPeople(async () => ({}), "c1")).rejects.toThrow();
  });

  it("reads once for everybody who asks, and again after a failure", async () => {
    const { asked, get } = server(() => page(["a"]));
    await Promise.all([companyPeople.load("c1", get), companyPeople.load("c1", get)]);
    await companyPeople.load("c1", get);
    expect(asked.length).toBe(1);
    expect(companyPeople.read("c1")).toMatchObject({ state: "ready", people: [{ id: "a", title: "Job a" }] });

    await companyPeople.load("c1", async () => Promise.reject(new Error("no internet")), true);
    expect(companyPeople.read("c1")).toMatchObject({ state: "failed", people: [{ id: "a" }] });
    await companyPeople.load("c1", get);
    expect(companyPeople.read("c1").state).toBe("ready");
  });

  it("shows nothing of one company in another, also when the answer comes late", async () => {
    let answer: (value: unknown) => void = () => {};
    const slow = companyPeople.load("c1", () => new Promise((done) => (answer = done)));
    await companyPeople.load("c2", async () => page(["z"]));
    answer(page(["a"]));
    await slow;
    expect(companyPeople.read("c1").people).toEqual([]);
    expect(companyPeople.read("c2").people.map(({ id }) => id)).toEqual(["z"]);
  });

  it("puts known people and all others into one list, without me and without who left", () => {
    const known = [
      { id: "me", name: "Me", active: true },
      { id: "b", name: "Bina", employeeId: "E2", active: true },
      { id: "left", name: "Left", active: false },
    ];
    const directory = ["me", "b", "left", "a"].map((id) => ({ id, name: id === "a" ? "Arun" : id, title: "" }));
    expect(everybody(known, directory, "me").map(({ id, name }) => [id, name])).toEqual([
      ["a", "Arun"],
      ["b", "Bina"],
    ]);
  });
}
