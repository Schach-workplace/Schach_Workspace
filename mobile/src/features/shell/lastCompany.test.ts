// U-SHELL-08: the last company opens again.
import { beforeEach, expect, it } from "vitest";
import { LastCompany, companyToOpen, type PhoneValues } from "./lastCompany";

const companies = [{ id: "a" }, { id: "b" }];
let saved: Map<string, string>;
let values: PhoneValues;
beforeEach(() => {
  saved = new Map();
  values = {
    get: async (key) => saved.get(key) ?? null,
    set: async (key, value) => void saved.set(key, value),
  };
});

it("opens the second company again after a restart", async () => {
  await new LastCompany(values).remember("u", "b");
  const last = await new LastCompany(values).read("u");
  expect(companyToOpen(companies, { last })).toBe("b");
});

it("opens the first company when the last one is gone, or nothing is known", async () => {
  expect(companyToOpen(companies, { last: "gone" })).toBe("a");
  expect(companyToOpen(companies, { last: await new LastCompany(values).read("u") })).toBe("a");
  expect(companyToOpen([], { last: "b" })).toBe("");
});

it("stays in the company that is open now", () => {
  expect(companyToOpen(companies, { open: "a", last: "b" })).toBe("a");
  expect(companyToOpen(companies, { open: "gone", last: "b" })).toBe("b");
});

it("remembers for each person", async () => {
  const last = new LastCompany(values);
  await last.remember("u", "b");
  await last.remember("", "a");
  await last.remember("other", "");
  expect(await last.read("other")).toBeNull();
  expect(await last.read("")).toBeNull();
  expect([...saved]).toEqual([["schach.company.u", "b"]]);
});

it("keeps the order of quick switches", async () => {
  const slowFirst: PhoneValues = {
    ...values,
    set: async (key, value) => {
      if (value === "a") await new Promise((resolve) => setTimeout(resolve, 5));
      saved.set(key, value);
    },
  };
  const last = new LastCompany(slowFirst);
  void last.remember("u", "a");
  void last.remember("u", "b");
  expect(await last.read("u")).toBe("b");
});

it("never stops the app when the phone cannot read or write", async () => {
  const broken: PhoneValues = {
    get: () => Promise.reject(new Error("locked")),
    set: () => Promise.reject(new Error("locked")),
  };
  const last = new LastCompany(broken);
  await last.remember("u", "b");
  expect(await last.read("u")).toBeNull();
});
