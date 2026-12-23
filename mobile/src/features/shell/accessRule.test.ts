// U-SHELL-05: one refused page does not clear the work.
import { beforeEach, describe, expect, it } from "vitest";
import { AccessRule, SAME_QUESTION_MS, provenLoss, type AccessSession, type LossReason } from "./accessRule";

const member: AccessSession = { user: { id: "u" }, companies: [{ id: "a" }, { id: "b" }] };
const status = (code: number, name = "") => Object.assign(new Error("refused"), { status: code, code: name });

let scope: string;
let time: number;
let asked: number;
let losses: LossReason[];
let answer: () => Promise<AccessSession>;
let rule: AccessRule;
const refuse = (code: number, path = "/companies/a/tasks/t", name = "", from = scope) =>
  rule.refused({ status: code, code: name, path, scope: from });

beforeEach(() => {
  scope = "1";
  time = 0;
  asked = 0;
  losses = [];
  answer = async () => member;
  rule = new AccessRule({
    open: () => ({ userId: "u", companyId: "a" }),
    scope: () => scope,
    ask: () => {
      asked++;
      return answer();
    },
    // As in the client: clearing starts a new generation.
    lost: (reason) => {
      losses.push(reason);
      scope += "+";
    },
    now: () => time,
  });
});

describe("one refused page", () => {
  it("keeps drafts and messages when the company is still open", async () => {
    expect(await refuse(404)).toBe("kept");
    expect(await refuse(403, "/companies/a/expenses/e")).toBe("kept");
    expect(losses).toEqual([]);
  });

  it("clears everything when the company is gone", async () => {
    answer = async () => ({ ...member, companies: [{ id: "b" }] });
    expect(await refuse(404)).toBe("lost");
    expect(losses).toEqual(["companyGone"]);
  });

  it("keeps everything when the question gets no answer, and asks again later", async () => {
    for (const failure of [status(0), status(503), new Error("cancelled")]) {
      answer = async () => {
        throw failure;
      };
      expect(await refuse(403)).toBe("unknown");
    }
    expect(losses).toEqual([]);
    expect(asked).toBe(3);
  });
});

describe("one question", () => {
  it("is shared by ten refused answers at once", async () => {
    let finish: (session: AccessSession) => void = () => {};
    answer = () => new Promise((resolve) => (finish = resolve));
    const results = Array.from({ length: 10 }, (_, i) => refuse(i % 2 ? 403 : 404, "/companies/a/tasks/" + i));
    expect(asked).toBe(1);
    finish(member);
    expect(await Promise.all(results)).toEqual(Array(10).fill("kept"));
    expect(asked).toBe(1);
  });

  it("clears once when ten refused answers show a real loss", async () => {
    answer = async () => ({ ...member, companies: [] });
    const old = scope;
    expect(await Promise.all(Array.from({ length: 10 }, () => refuse(404)))).toEqual(Array(10).fill("lost"));
    expect(losses).toEqual(["companyGone"]);
    // A straggler of the cleared access changes nothing.
    expect(await refuse(404, undefined, "", old)).toBe("lost");
    expect([asked, losses.length]).toEqual([1, 1]);
  });

  it("covers stragglers, but a later refusal asks again", async () => {
    await refuse(404);
    time = SAME_QUESTION_MS - 1;
    expect(await refuse(404)).toBe("kept");
    expect(asked).toBe(1);
    time = SAME_QUESTION_MS;
    await refuse(404);
    expect(asked).toBe(2);
  });
});

describe("a real loss", () => {
  it("401 clears at once, without a question, and only once", async () => {
    const old = scope;
    const first = refuse(401);
    expect(losses).toEqual(["signedOut"]);
    expect(await first).toBe("lost");
    expect(await refuse(401, undefined, "", old)).toBe("lost");
    expect([asked, losses.length]).toEqual([0, 1]);
  });

  it("a refused company or session needs no question", async () => {
    expect(await refuse(403, "/companies/a/bootstrap?x=1")).toBe("lost");
    expect(losses).toEqual(["companyGone"]);
    expect(asked).toBe(0);
    expect(provenLoss({ status: 404, path: "/auth/session" })).toBe("signedOut");
    expect(provenLoss({ status: 404, path: "/companies/a/tasks/bootstrap" })).toBeNull();
  });

  it("another company that is refused does not clear the open one", async () => {
    expect(await refuse(403, "/companies/b/bootstrap")).toBe("kept");
    expect(asked).toBe(1);
  });

  it("a first password that is required opens that page", async () => {
    expect(await refuse(403, undefined, "password_change_required")).toBe("lost");
    expect(losses).toEqual(["passwordRequired"]);
  });

  it("the question itself can find the loss", async () => {
    answer = async () => {
      throw status(401);
    };
    await refuse(404);
    answer = async () => ({ ...member, user: { id: "other" } });
    await refuse(404);
    answer = async () => ({ ...member, passwordChangeRequired: true });
    await refuse(404);
    expect(losses).toEqual(["signedOut", "signedOut", "passwordRequired"]);
  });

  it("clears once when a 401 arrives while the question runs", async () => {
    let finish: (session: AccessSession) => void = () => {};
    answer = () => new Promise((resolve) => (finish = resolve));
    const page = refuse(404);
    await refuse(401);
    finish({ ...member, companies: [] });
    expect(await page).toBe("lost");
    expect(losses).toEqual(["signedOut"]);
  });
});

it("ignores refusals and answers of an earlier company", async () => {
  expect(await refuse(401, undefined, "", "0")).toBe("stale");
  let finish: (session: AccessSession) => void = () => {};
  answer = () => new Promise((resolve) => (finish = resolve));
  const page = refuse(404);
  scope = "2";
  finish({ ...member, companies: [] });
  expect(await page).toBe("stale");
  expect(losses).toEqual([]);
});
