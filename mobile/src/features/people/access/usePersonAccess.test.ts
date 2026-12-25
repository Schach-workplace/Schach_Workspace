// @vitest-environment happy-dom
// U-PEOPLE-04: the roles that may be given, what is sent, every refusal, the sign-in email and the password link.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { NativeApiError } from "../../../client";
import { clearAllDrafts } from "../../../conversationDrafts";
import type { PeoplePerson } from "../../../people";
import { mayChangeAccess, mayEndAccess, refusalText, rolesFor } from "./accessRules";
import { changeLines, changeWords } from "./accessWords";
import { usePasswordLink, usePersonAccess, type PersonAccess } from "./usePersonAccess";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), publicRequest: vi.fn(), sent: vi.fn() }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => env.sent }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("react-native", () => ({ Platform: { OS: "android" }, StyleSheet: { create: (value: unknown) => value } }));
vi.mock("../../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../client", () => ({
  client: { endpoint: "https://test.invalid", generation: 1, request: env.request, publicRequest: env.publicRequest },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));

const person = (id: string, role: string, more: Partial<PeoplePerson> = {}): PeoplePerson => ({
  id, role, membershipId: `m-${id}`, name: id, email: `${id}@example.test`, departmentId: "", managerId: "", title: "Engineer",
  capacityHours: 40, active: true, membershipVersion: 3, memberAccessEpoch: 1, companyPermissionEpoch: 1, ...more,
});
const ROLES = ["founder", "ceo", "admin", "head", "manager", "finance", "member", "viewer"];

type Link = ReturnType<typeof usePasswordLink>;
let hook: { access: PersonAccess; link: Link };
const capture = (value: typeof hook) => {
  hook = value;
};
function Probe({ who, onHook }: { who: PeoplePerson; onHook: (value: typeof hook) => void }) {
  const access = usePersonAccess(who);
  const link = usePasswordLink(who);
  useEffect(() => onHook({ access, link }));
  return null;
}

let root: Root;
let people: PeoplePerson[];
let answer: () => unknown;
const open = (who: PeoplePerson) =>
  act(async () => {
    root.render(createElement(Probe, { who, onHook: capture }));
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
const run = (what: () => unknown) =>
  act(async () => {
    await what();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
const patches = () => env.request.mock.calls.filter(([, method]) => method === "PATCH");
const onSaved = vi.fn();

function start(role: string) {
  const me = person("me", role);
  people = [me, person("dev", "member")];
  env.w = {
    company: "c", foreground: true, session: { user: { id: "me" } }, policyEpoch: 0, recordEpoch: 0, attentionEpoch: 0,
    work: { readBasis: "b", me, people, departments: [] },
    refresh: vi.fn(async () => {}),
  };
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearAllBusinessAttempts();
  clearAllDrafts();
  vi.resetAllMocks();
  start("founder");
  answer = () => ({ id: "dev" });
  env.request.mockImplementation(async (path: string) =>
    path.endsWith("/people/context") ? { people, departments: [], roles: ROLES, readBasis: "b" } : answer(),
  );
  env.publicRequest.mockResolvedValue({ available: true });
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

describe("who may do what", () => {
  const [founder, ceo, admin, member] = ["founder", "ceo", "admin", "member"].map((role) => person(role, role));

  it("gives no role above the own one", () => {
    const roles = rolesFor(admin, member, ROLES);
    expect(roles).toContain("member");
    expect(roles).not.toContain("founder");
    expect(roles).not.toContain("ceo");
  });

  it("changes nobody with a higher role, and a member changes nobody", () => {
    expect(mayChangeAccess(admin, founder)).toBe(false);
    expect(mayChangeAccess(admin, ceo)).toBe(false);
    expect(mayChangeAccess(member, member)).toBe(false);
    expect(mayChangeAccess(admin, member)).toBe(true);
  });

  it("ends no own access, and not the access of a leader of the same level", () => {
    const other = person("other", "admin");
    expect(mayEndAccess(admin, admin)).toBe(false);
    expect(mayEndAccess(admin, other)).toBe(false);
    expect(rolesFor(admin, other, ROLES)).toEqual(["admin"]);
    expect(mayEndAccess(founder, person("second", "founder"))).toBe(true);
  });
});

it("saves with the version that was read, and closes before the lists are read again", async () => {
  await open(people[1]);
  await run(() => hook.access.set({ title: "Lead" }));
  expect(hook.access.typed).toBe(true);
  expect(hook.access.signsOut).toBe(false);
  await run(() => hook.access.save(onSaved));
  expect(patches()).toEqual([
    [
      "/companies/c/people/dev",
      "PATCH",
      { expectedVersion: 3, employeeId: "", role: "member", departmentId: "", managerId: "", title: "Lead", capacityHours: 40 },
    ],
  ]);
  expect(onSaved.mock.invocationCallOrder[0]).toBeLessThan(env.w.refresh.mock.invocationCallOrder[0]);
});

it("brings an inactive person back only when it was turned on", async () => {
  people[1] = person("dev", "member", { active: false });
  await open(people[1]);
  await run(() => hook.access.setReactivate(true));
  expect(hook.access.signsOut).toBe(true);
  await run(() => hook.access.save(onSaved));
  expect(patches()[0][2]).toMatchObject({ active: true });
});

it("keeps what was typed after a refusal, and shows the words of the server", async () => {
  answer = () => {
    throw new NativeApiError(422, "invalid", "A manager must be active.");
  };
  await open(people[1]);
  await run(() => hook.access.set({ title: "Lead" }));
  await run(() => hook.access.save(onSaved));
  expect(refusalText(hook.access.failure)).toBe("A manager must be active.");
  expect(hook.access.draft.title).toBe("Lead");
  expect(onSaved).not.toHaveBeenCalled();
});

it("takes only complete weekly hours, and sends them as a number", async () => {
  await open(people[1]);
  for (const capacityInput of ["", "31.", "169", "Infinity", "-1"]) {
    await run(() => hook.access.set({ capacityInput }));
    expect(hook.access.draft.capacityInput).toBe(capacityInput);
    expect(hook.access.valid, capacityInput).toBe(false);
  }
  await run(() => hook.access.save(onSaved));
  expect(patches()).toEqual([]);
  for (const capacityInput of ["0", "168", ".5", "31.5"]) {
    await run(() => hook.access.set({ capacityInput }));
    expect(hook.access.valid, capacityInput).toBe(true);
  }
  await run(() => hook.access.save(onSaved));
  expect(patches()[0][2]).toMatchObject({ capacityHours: 31.5, expectedVersion: 3 });
  expect(patches()[0][2]).not.toHaveProperty("capacityInput");
});

it("keeps what was typed while the server is away, and drops it when the access is refused", async () => {
  let refuses = 0;
  env.request.mockImplementation(async () => {
    if (refuses) throw new NativeApiError(refuses, "refused", "Server words");
    return { people, departments: [], roles: ROLES, readBasis: "b" };
  });
  await open(people[1]);
  await run(() => hook.access.set({ title: "Lead" }));
  await run(() => hook.access.setEmail("new@example.test"));
  await run(() => hook.access.setActorPassword("only-for-this-test"));

  refuses = 503;
  env.w = { ...env.w, recordEpoch: 1 };
  await open(people[1]);
  expect(hook.access.refused).toBe(false);
  expect(hook.access.draft.title).toBe("Lead");
  expect(hook.access.email).toBe("new@example.test");

  refuses = 403;
  env.w = { ...env.w, recordEpoch: 2 };
  await open(people[1]);
  expect(hook.access.refused).toBe(true);
  expect(hook.access.typed).toBe(false);
  expect(hook.access.actorPassword).toBe("");

  refuses = 0;
  await run(() => hook.access.context.retry());
  expect(hook.access.refused).toBe(false);
  expect(hook.access.draft.title).toBe("Engineer");
  expect(hook.access.email).toBe("dev@example.test");
});

it("reads the person again after somebody else changed it", async () => {
  answer = () => {
    throw new NativeApiError(409, "version_conflict", "Changed.");
  };
  await open(people[1]);
  await run(() => hook.access.set({ title: "Lead" }));
  await run(() => hook.access.save(onSaved));
  expect(refusalText(hook.access.failure)).toContain("Load again");
  people = [people[0], person("dev", "member", { title: "Planner", membershipVersion: 4 })];
  await run(() => hook.access.readAgain());
  expect(hook.access.draft).toMatchObject({ title: "Planner", expectedVersion: 4 });
  expect(hook.access.failure).toBeNull();
});

describe("the sign-in email", () => {
  it("needs the own password, and forgets it when it is sent", async () => {
    await open(people[1]);
    await run(() => hook.access.setEmail("New@example.test"));
    expect(hook.access.valid).toBe(false);
    await run(() => hook.access.setActorPassword("only-for-this-test"));
    expect(hook.access.valid).toBe(true);
    answer = () => {
      throw new NativeApiError(400, "invalid_password", "Wrong password.");
    };
    await run(() => hook.access.save(onSaved));
    expect(patches()[0][2]).toMatchObject({
      email: "new@example.test", expectedEmail: "dev@example.test", actorPassword: "only-for-this-test",
    });
    expect(hook.access.actorPassword).toBe("");
    expect((hook.access.failure as NativeApiError).code).toBe("invalid_password");
  });

  it("forgets the own password when the app goes to the back, not the new email", async () => {
    await open(people[1]);
    await run(() => hook.access.setEmail("new@example.test"));
    await run(() => hook.access.setActorPassword("only-for-this-test"));
    env.w = { ...env.w, foreground: false };
    await open(people[1]);
    env.w = { ...env.w, foreground: true };
    await open(people[1]);
    expect(hook.access.actorPassword).toBe("");
    expect(hook.access.email).toBe("new@example.test");
    expect(hook.access.valid).toBe(false);
  });

  it("is only for the founder, and not for the own email", async () => {
    await open(people[0]);
    expect(hook.access.mayCorrect).toBe(false);
    start("admin");
    await open(people[1]);
    expect(hook.access.mayCorrect).toBe(false);
  });
});

describe("the password link", () => {
  it("cannot be sent when the server sends no email", async () => {
    env.publicRequest.mockResolvedValue({ available: false });
    await open(people[1]);
    expect(hook.link.available).toBe(false);
    await run(() => hook.link.send(async () => true));
    expect(env.request.mock.calls.some(([, method]) => method === "POST")).toBe(false);
  });

  it("is sent after the question, once", async () => {
    await open(people[1]);
    await run(() => hook.link.send(async () => false));
    expect(env.request.mock.calls.some(([, method]) => method === "POST")).toBe(false);
    await run(() => hook.link.send(async () => true));
    expect(env.request).toHaveBeenLastCalledWith("/companies/c/people/dev/password-reset", "POST", {});
  });

  it("is not sent when the company changed while the question was open", async () => {
    await open(people[1]);
    let say!: (yes: boolean) => void;
    let sending!: ReturnType<Link["send"]>;
    await run(() => {
      sending = hook.link.send(() => new Promise((resolve) => (say = resolve)));
    });
    env.w = { ...env.w, company: "other" };
    await open(people[1]);
    await run(() => say(true));
    expect(await sending).toEqual({ sent: false });
    expect(env.request.mock.calls.some(([, method]) => method === "POST")).toBe(false);
    await run(() => hook.link.send(async () => true));
    expect(env.request).toHaveBeenLastCalledWith("/companies/other/people/dev/password-reset", "POST", {});
  });
});

it("says line by line what changes", () => {
  const lists = { people: [person("boss", "admin", { name: "Rohan" })], departments: [{ id: "d1", name: "Finance" }] };
  const lines = changeLines(
    person("dev", "member"),
    { role: "manager", departmentId: "d1", managerId: "boss", title: "Engineer", capacityInput: "31.5", capacityHours: 40 },
    lists,
  );
  expect(lines.map(changeWords)).toEqual([
    "Role: Member → Manager", "Department: None → Finance", "Reports to: Nobody → Rohan", "Hours a week: 40 → 31.5",
  ]);
});
