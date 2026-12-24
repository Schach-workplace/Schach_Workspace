// @vitest-environment happy-dom
// C-MEET-08: every state and reason of a recap has a clear text. Also the cases of the old MeetingRecap.test.tsx that
// belong to the logic: check before approve, one task, out of date, refused, one key for a retry.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  recapApprovedAnswer,
  recapDraftAnswer,
  recapExistingTaskAnswer,
  recapSourcesAnswer,
} from "../../../../../shared/communication/meetingRecap.cases";
import { RECAP_POLL_MS, parseRecap, parseRecapSources, type Recap } from "../../../../../shared/communication/meetingRecap";
import { NativeApiError } from "../../../client";
import { endedWords, noRecapText, recapMissing, recapNotice, stepSecond } from "./recapWords";
import { useRecap, type RecapState } from "./useRecap";

const env = vi.hoisted(() => ({ ask: vi.fn(), keys: 0 }));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
vi.mock("../../../ui/MonthGrid", () => ({ dayLabel: (day: string) => (day === "2026-12-31" ? "Thu 31 Dec 2026" : day) }));
vi.mock("../../../ui/TimeField", () => ({ timeLabel: (time: string) => time }));
vi.mock("../../../client", () => ({
  client: { requestRecap: env.ask },
  NativeApiError: class extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));

const BASE = "/companies/co/calls/call/recaps";
const ONE = `${BASE}/rcp_1`;
type Answer = unknown | ((body: any) => unknown);
let answers: Record<string, Answer>;
let state: RecapState;
let root: Root;
const first = (list: readonly Recap[]) => list[0]?.id ?? "";

function Probe({ foreground = true }: { foreground?: boolean }) {
  const view = useRecap({ company: "co", call: "call", foreground, pick: first });
  useLayoutEffect(() => {
    state = view;
  });
  return null;
}
const settle = (step: () => unknown = () => {}) =>
  act(async () => {
    void step();
    await vi.advanceTimersByTimeAsync(10);
  });
const show = () => settle(() => root.render(createElement(Probe)));
const refuse = (status: number, code = "", words = "Words of the server") => () => {
  throw new NativeApiError(status, code, words);
};
const calls = (key: string) =>
  env.ask.mock.calls.filter(([path, method]) => `${method ?? "GET"} ${path}` === key).map(([, , body]) => body);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  env.keys = 0;
  answers = {
    [`GET ${BASE}`]: { recaps: [] },
    "GET /companies/co/calls/call/recap-sources": recapSourcesAnswer(),
  };
  env.ask.mockReset().mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    const key = `${method} ${path}`;
    if (!(key in answers)) throw new NativeApiError(500, "", `No answer for ${key}`);
    const answer = answers[key];
    return structuredClone(typeof answer === "function" ? answer(body) : answer);
  });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

/** The page opens with one recap. */
const withRecap = async (answer: { recap: Record<string, unknown> }) => {
  answers[`GET ${BASE}`] = { recaps: [answer.recap] };
  answers[`GET ${ONE}`] = answer;
  await show();
};

describe("C-MEET-08: words", () => {
  const recapOf = (more: Record<string, unknown>) => parseRecap(recapApprovedAnswer(undefined, more))!;

  it("has a text for each state, and none for an approved one", () => {
    const texts = ["generating", "failed", "draft", "stale", "discarded"].map((one) => recapNotice(recapOf({ state: one }))?.text);
    expect(texts.every((text) => !!text && text.length > 20)).toBe(true);
    expect(new Set(texts).size).toBe(5);
    expect(recapNotice(recapOf({}))).toBe(null);
  });

  it("says each reason in its own words", () => {
    const stale = ["source_corrected", "source_deleted", "source_expired", "consent_withdrawn", "access_changed", "draft_expired"];
    const failed = ["provider_unavailable", "transcript_unavailable", "invalid_output", "source_too_large", "provider_timeout"];
    const texts = [
      ...stale.map((staleReason) => recapNotice(recapOf({ state: "stale", staleReason }))!.text),
      ...failed.map((reasonCode) => recapNotice(recapOf({ state: "failed", reasonCode }))!.text),
    ];
    expect(new Set(texts).size).toBe(stale.length + failed.length);
    expect(recapNotice(recapOf({ state: "failed", reasonCode: "something_new" }))!.text).toBe("The draft did not work. Try again.");
  });

  it("says why there is no recap", () => {
    const of = (more: Record<string, unknown>) => noRecapText(parseRecapSources(recapSourcesAnswer(more)));
    expect(of({ transcripts: [] })).toBe("There is no recap. Captions were off in this meeting.");
    expect(of({ transcripts: [{ id: "cap_1", complete: false }] })).toContain("not finished");
    expect(of({ available: false, reasonCode: "transcript_unavailable" })).toContain("not available on this server");
    expect(of({})).toContain("Nobody has shared a recap");
  });

  it("says who and until when, and how the meeting ended", () => {
    const name = () => "Aditi Rao";
    expect(stepSecond({ ownerId: "a", dueDate: "2026-12-31" }, name, "2026-12-24")).toBe("Aditi Rao, by Thu 31 Dec");
    expect(stepSecond({ ownerId: "a", dueDate: "2026-12-25" }, name, "2026-12-24")).toBe("Aditi Rao, by tomorrow");
    expect(stepSecond({ ownerId: "a", dueDate: "" }, name, "2026-12-24")).toBe("Aditi Rao");
    const o = { startAt: "2026-12-24T10:00:00Z", endAt: "2026-12-24T11:00:00Z", endedAt: "2026-12-24T10:32:00Z" };
    expect(endedWords(o, 4, Date.parse("2026-12-24T12:00:00Z"))).toBe("Ended, 32 minutes, group of 4");
    expect(endedWords(o, 4, Date.parse("2026-12-24T10:10:00Z"))).toBeUndefined();
  });
});

describe("reading", () => {
  it("tells a page that never had anything from one that was taken away", async () => {
    answers[`GET ${BASE}`] = refuse(404);
    await show();
    expect(state.status).toBe("none");
    answers[`GET ${BASE}`] = { recaps: [] };
    await settle(() => state.load());
    expect(state.status).toBe("ready");
    answers[`GET ${BASE}`] = refuse(403);
    await settle(() => state.load());
    expect(state).toMatchObject({ status: "refused", sources: null, recap: null, recaps: [] });
  });

  it("keeps the recap when the server only has a problem, and drops it when it is refused", async () => {
    await withRecap(recapApprovedAnswer());
    expect(state.recap?.summary[0].text).toBe("Plan agreed.");
    answers[`GET ${BASE}`] = refuse(503);
    await settle(() => state.load());
    expect(state.status).toBe("ready");
    expect(state.recap?.id).toBe("rcp_1");
    expect(state.problem).toBe("Words of the server");
    answers[`GET ${ONE}`] = refuse(404);
    await settle(() => state.open("rcp_1"));
    expect(state).toMatchObject({ recap: null, recaps: [], problem: "This is not available any more." });
  });

  it("is failed when nothing came, and tries again", async () => {
    answers[`GET ${BASE}`] = refuse(503);
    await show();
    expect(state.status).toBe("failed");
    answers[`GET ${BASE}`] = { recaps: [] };
    await settle(() => state.load());
    expect(state.status).toBe("ready");
  });
});

describe("choose the parts", () => {
  it("sends nothing without a line, and the same key for a retry of the same lines", async () => {
    await show();
    await settle(() => state.create());
    expect(calls(`POST ${BASE}`)).toHaveLength(0);
    await settle(() => state.chooseAll());
    expect(state.chosen).toEqual(["s1", "s2"]); // the third one was not kept
    answers[`POST ${BASE}`] = refuse(503);
    await settle(() => state.create());
    await settle(() => state.create());
    await settle(() => state.choose(["s1"]));
    await settle(() => state.create());
    expect(calls(`POST ${BASE}`).map((body) => body.retryKey)).toEqual(["key-1", "key-1", "key-2"]);
    expect(state.chosen).toEqual(["s1"]);
  });

  it("knows a selection that is too long", async () => {
    answers["GET /companies/co/calls/call/recap-sources"] = recapSourcesAnswer({ limits: { segments: 1, characters: 50, bytes: 50 } });
    await show();
    await settle(() => state.choose(["s1", "s2"]));
    expect(state.fits).toBe(false);
    await settle(() => state.chooseAll());
    expect(state.chosen).toEqual(["s1"]);
    expect(state.fits).toBe(true);
  });

  it("waits for the draft, also after a failed question", async () => {
    await show();
    await settle(() => state.choose(["s1"]));
    answers[`POST ${BASE}`] = { recap: { id: "rcp_1", state: "generating", mine: true } };
    answers[`GET ${ONE}`] = refuse(503);
    await settle(() => state.create());
    expect(state.recap?.state).toBe("generating");
    expect(state.chosen).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(RECAP_POLL_MS));
    expect(state.recap?.state).toBe("generating");
    answers[`GET ${ONE}`] = recapDraftAnswer();
    await act(() => vi.advanceTimersByTimeAsync(RECAP_POLL_MS));
    expect(state.recap?.state).toBe("draft");
    expect(state.edit?.actions[0]).toMatchObject({ title: "Send the plan", ownerId: "", priority: "medium" });
  });

  it("drops everything when the call is refused while more lines load", async () => {
    answers["GET /companies/co/calls/call/recap-sources"] = recapSourcesAnswer({ nextOffset: 3 });
    answers["GET /companies/co/calls/call/recap-sources?transcript=cap_1&offset=3"] = refuse(403);
    await show();
    await settle(() => state.choose(["s1"]));
    await settle(() => state.more());
    expect(state).toMatchObject({ status: "refused", sources: null, chosen: [] });
  });
});

describe("more lines", () => {
  const MORE = "GET /companies/co/calls/call/recap-sources?transcript=cap_1&offset=3";
  beforeEach(() => {
    answers["GET /companies/co/calls/call/recap-sources"] = recapSourcesAnswer({ nextOffset: 3 });
  });

  it("writes a draft while more lines load by themselves", async () => {
    let come!: () => void;
    answers[MORE] = () => recapSourcesAnswer();
    const usual = env.ask.getMockImplementation()!;
    env.ask.mockImplementation(async (path: string, ...rest: unknown[]) => {
      if (path.includes("offset=3")) await new Promise<void>((resolve) => (come = resolve));
      return usual(path, ...rest);
    });
    answers[`POST ${BASE}`] = { recap: { id: "rcp_1", state: "generating", mine: true } };
    await show();
    const lines = state.sources!.segments.length;
    await settle(() => {
      void state.more();
      void state.more(); // never two at once
    });
    expect(state.linesState).toBe("loading");
    await settle(() => state.choose(["s1"]));
    await settle(() => state.create());
    expect(calls(`POST ${BASE}`)).toHaveLength(1);
    await settle(() => come());
    expect(calls(MORE)).toHaveLength(1);
    expect(state.linesState).toBe("");
    expect(state.sources!.segments).toHaveLength(2 * lines);
  });

  it("keeps the lines and the choice when the next ones do not come", async () => {
    answers[MORE] = refuse(503);
    await show();
    await settle(() => state.choose(["s1"]));
    await settle(() => state.more());
    expect(state).toMatchObject({ status: "ready", linesState: "failed", chosen: ["s1"], problem: "Words of the server" });
    expect(state.sources?.nextOffset).toBe(3);
  });
});

describe("check and approve", () => {
  it("names what is missing, and approves exactly what was checked", async () => {
    await withRecap(recapDraftAnswer());
    expect(recapMissing(state.edit!).map(({ text }) => text)).toEqual(["Choose who does step 1.", "Choose who does step 2."]);
    await settle(() => state.approve());
    expect(calls(`POST ${ONE}/approve`)).toHaveLength(0); // never without the check

    await settle(() => state.changeStep(0, { ownerId: "asha", reviewerId: "me", departmentId: "eng", priority: "high", dueDate: "2026-12-30" }));
    await settle(() => state.change({ actions: state.edit!.actions.slice(0, 1), recipientIds: ["asha"] }));
    expect(state.changed).toBe(true);
    answers[`POST ${ONE}/preview`] = { reviewHash: "hash", blockedUserIds: [] };
    answers[`POST ${ONE}/approve`] = recapApprovedAnswer();
    await settle(() => state.check());
    expect(state.preview?.reviewHash).toBe("hash");
    await settle(() => state.approve());

    const [checked] = calls(`POST ${ONE}/preview`);
    const [approved] = calls(`POST ${ONE}/approve`);
    expect(checked.items).toEqual([
      {
        title: "Send the plan", description: "To the client.", segmentIds: ["s1", "s2"], ownerId: "asha",
        dueDate: "2026-12-30", reviewerId: "me", departmentId: "eng", priority: "high",
      },
    ]);
    expect(approved.items).toEqual(checked.items);
    expect(approved).toMatchObject({ approved: true, recipientIds: ["asha"], intelligenceBasis: { reviewHash: "hash" } });
    expect(state.recap?.state).toBe("approved");
  });

  it("needs a new check after every change", async () => {
    await withRecap(recapDraftAnswer());
    answers[`POST ${ONE}/preview`] = { reviewHash: "hash" };
    await settle(() => state.check());
    await settle(() => state.addStep(["s1"]));
    expect(state.preview).toBe(null);
    expect(state.edit!.actions[2]).toMatchObject({ segmentIds: ["s1"], ownerId: "" });
  });

  it("shows that the recap went out of date, not the old words", async () => {
    await withRecap(recapDraftAnswer());
    answers[`POST ${ONE}/preview`] = refuse(409, "recap_stale", "Out of date");
    answers[`GET ${ONE}`] = recapDraftAnswer({ state: "stale", staleReason: "source_corrected" });
    await settle(() => state.check());
    expect(state.recap?.state).toBe("stale");
    expect(state.edit).toBe(null);
    expect(state.problem).toBe("Out of date");
  });

  it("takes a recap back", async () => {
    await withRecap(recapApprovedAnswer());
    answers[`POST ${ONE}/discard`] = {};
    await settle(() => state.discard());
    expect(state).toMatchObject({ recap: null, recaps: [] });
  });
});

describe("a task from a step", () => {
  const TASK = `POST ${ONE}/items/rci_1/task`;
  it("is made once, and only after the person saw who can open it", async () => {
    await withRecap(recapApprovedAnswer());
    answers[`${TASK}-preview`] = { outcome: "created", reviewHash: "th", audienceUserIds: ["me", "asha"], roleReaderIds: [] };
    await settle(() => state.checkTask(state.recap!.items[0]));
    expect(state.task?.preview.audienceUserIds).toEqual(["me", "asha"]);
    expect(calls(TASK)).toHaveLength(0);
    answers[TASK] = {};
    answers[`GET ${ONE}`] = recapApprovedAnswer({ state: "available", id: "t", title: "Send the plan", status: "todo" });
    await settle(() => {
      void state.makeTask();
      void state.makeTask();
    });
    expect(calls(TASK)).toEqual([{ reviewHash: "th", confirmAudience: true }]);
    expect(state.task).toBe(null);
    expect(state.recap?.items[0].task).toMatchObject({ state: "available", id: "t" });
  });

  it("offers the task that exists already, with what differs", async () => {
    await withRecap(recapApprovedAnswer());
    answers[`${TASK}-preview`] = recapExistingTaskAnswer;
    await settle(() => state.checkTask(state.recap!.items[0]));
    expect(state.task?.preview).toMatchObject({ outcome: "existing", existingTask: { id: "t" } });
    expect(state.task?.preview.differences).toHaveLength(3);
  });

  it("shows the task that somebody made a moment ago", async () => {
    await withRecap(recapApprovedAnswer());
    answers[`${TASK}-preview`] = { outcome: "existing", task: { id: "t" } };
    answers[`GET ${ONE}`] = recapApprovedAnswer({ state: "available", id: "t", title: "Send the plan", status: "todo" });
    await settle(() => state.checkTask(state.recap!.items[0]));
    expect(state.task).toBe(null);
    expect(state.recap?.items[0].task.state).toBe("available");
  });
});
