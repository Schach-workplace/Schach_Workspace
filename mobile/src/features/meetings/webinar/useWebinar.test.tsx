// @vitest-environment happy-dom
// M9-T16.1: the logic of the webinar and of the stage: what NativeWebinar, WebinarManager and StagePanel did.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAGE_REFRESH_MS } from "../../../../../shared/communication/stage";
import { NativeApiError } from "../../../client";
import { useListeners, useStage, type StageState } from "./useStage";
import { planProblem, useWebinar, type WebinarView } from "./useWebinar";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  client: { generation: 1, request: (..._all: unknown[]): unknown => undefined },
  hint: undefined as ((hint: unknown) => void) | undefined,
  release: vi.fn(),
  keys: 0,
  local: { permissions: { canPublish: false }, setMicrophoneEnabled: vi.fn(), setCameraEnabled: vi.fn(), setScreenShareEnabled: vi.fn() } as any,
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
vi.mock("@livekit/react-native", () => ({
  useLocalParticipant: () => ({ localParticipant: env.local, isMicrophoneEnabled: false }),
}));
vi.mock("../../../client", () => ({
  client: env.client,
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
vi.mock("../../../realtime", () => ({
  acquireRealtime: () => ({
    connection: {
      onHint: (listener: (hint: unknown) => void) => {
        env.hint = listener;
        return () => {
          env.hint = undefined;
        };
      },
    },
    release: env.release,
  }),
}));

const PATH = "/companies/co/conversations/room/webinar";
const STAGE = "/companies/co/calls/call/stage";
const webinar = {
  id: "w", title: "Safety on site", description: "", startsAt: "2026-12-30T10:00:00Z", registrationRequired: true,
  questionsOpen: true, state: "open", version: 4,
};
const view = (more: Record<string, unknown> = {}) => ({
  webinar, canManage: false, canRegister: true, registered: false, full: false, registrations: 3, audienceCap: 39, ...more,
});
const stageOf = (me: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
  stage: { callId: "call", me, speakers: [], audience: 2, audienceCap: 39, requests: [], invited: [], listeners: [], ...more },
});

let answers: Record<string, unknown>;
let root: Root;
let state: WebinarView;
let stage: StageState;
let listeners: ReturnType<typeof useListeners>;
const onSources = vi.fn();

function WebinarProbe({ active = true }: { active?: boolean }) {
  const now = useWebinar({ company: "co", conversation: "room", active });
  useLayoutEffect(() => {
    state = now;
  });
  return null;
}
function StageProbe() {
  const now = useStage({ company: "co", conversation: "room", callId: "call", foreground: true, onSources });
  useLayoutEffect(() => {
    stage = now;
  });
  return null;
}
function ListenersProbe() {
  const now = useListeners(STAGE, true);
  useLayoutEffect(() => {
    listeners = now;
  });
  return null;
}
const settle = (step: () => unknown = () => {}, ms = 10) =>
  act(async () => {
    void step();
    await vi.advanceTimersByTimeAsync(ms);
  });
const calls = (key: string) =>
  env.request.mock.calls.filter(([path, method]) => `${method ?? "GET"} ${path}` === key).map(([, , body]) => body);
const refusal = (status: number, words = "Words of the server") => new NativeApiError(status, "", words);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.keys = 0;
  env.client.generation = 1;
  env.client.request = env.request;
  env.local = { ...env.local, permissions: { canPublish: false } };
  answers = { [`GET ${PATH}`]: view(), [`GET ${PATH}/questions`]: { questions: [], canModerate: false } };
  env.request.mockImplementation(async (path: string, method = "GET") => {
    const answer = answers[`${method} ${path}`];
    if (answer instanceof Error) throw answer;
    return structuredClone(answer ?? {});
  });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe("webinar", () => {
  const show = (active = true) => settle(() => root.render(createElement(WebinarProbe, { active })));

  it("keeps a place in the webinar: the note goes with it, and the state comes from the server", async () => {
    await show();
    await settle(() => state.setNote("  I come late "));
    answers[`GET ${PATH}`] = view({ registered: true });
    await settle(() => {
      void state.register();
      void state.register(); // a fast second tap
    });
    expect(calls(`POST ${PATH}/registration`)).toEqual([{ note: "I come late" }]);
    expect(state.state?.registered).toBe(true);
    expect(state.note).toBe("");
  });

  it("keeps the place in view when reading fails, and hides everything after a refusal", async () => {
    answers[`GET ${PATH}`] = view({ registered: true });
    await show();
    answers[`GET ${PATH}`] = refusal(503);
    await settle(() => {}, STAGE_REFRESH_MS);
    expect(state).toMatchObject({ status: "ready", state: { registered: true } });
    answers[`GET ${PATH}`] = refusal(403);
    await settle(() => env.hint?.({ kind: "refetch_required" }));
    expect(state).toMatchObject({ status: "refused", state: null, questions: [] });
  });

  it("is failed, not empty, when nothing came", async () => {
    answers[`GET ${PATH}`] = refusal(503);
    await show();
    expect(state.status).toBe("failed");
  });

  it("asks a question once, also after a lost answer", async () => {
    answers[`GET ${PATH}`] = view({ registered: true });
    await show();
    expect(state.canAsk).toBe(true);
    await settle(() => state.setBody("Who brings the helmets?"));
    answers[`POST ${PATH}/questions`] = refusal(503);
    await settle(() => state.ask());
    expect(state.body).toBe("Who brings the helmets?");
    expect(state.problem).toBe("Words of the server");
    answers[`POST ${PATH}/questions`] = {};
    await settle(() => state.ask());
    expect(calls(`POST ${PATH}/questions`).map((body) => body.clientKey)).toEqual(["key-1", "key-1"]);
    expect(state.body).toBe("");
  });

  it("does not let a person ask before signing up", async () => {
    await show();
    expect(state.canAsk).toBe(false);
  });

  it("sends the version of the webinar that the host saw", async () => {
    answers[`GET ${PATH}`] = view({ canManage: true });
    await show();
    await settle(() => state.end("closed"));
    await settle(() => state.turnQuestions());
    expect(calls(`PATCH ${PATH}`)).toEqual([
      { expectedWebinarId: "w", expectedVersion: 4, state: "closed" },
      { expectedWebinarId: "w", expectedVersion: 4, questionsOpen: false },
    ]);
  });

  it("reads the notes only on demand, and drops them", async () => {
    answers[`GET ${PATH}`] = view({ canManage: true });
    answers[`GET ${PATH}/registrations`] = { registrations: [{ userId: "a", note: "Private" }] };
    await show();
    expect(calls(`GET ${PATH}/registrations`)).toHaveLength(0);
    await settle(() => state.loadPeople());
    expect(state.people?.[0].note).toBe("Private");
    await settle(() => state.closePeople());
    expect(state.people).toBe(null);
    await settle(() => state.loadPeople());
    answers[`GET ${PATH}`] = view({ canManage: false });
    await settle(() => state.load());
    expect(state.people).toBe(null); // not a host any more
  });

  it("plans on the clock of the phone, and refuses a time that is over", async () => {
    const plan = { title: " Safety ", day: "2026-12-30", time: "15:30" };
    const now = Date.now();
    expect(planProblem({ ...plan, title: " " }, "Asia/Kolkata", now)?.at).toBe("title");
    expect(planProblem({ ...plan, day: "" }, "Asia/Kolkata", now)?.at).toBe("day");
    expect(planProblem({ ...plan, day: "2026-12-24" }, "Asia/Kolkata", now)?.at).toBe("time"); // it is 17:30 there
    expect(planProblem(plan, "Asia/Kolkata", now)).toBe(null);
    answers[`GET ${PATH}`] = view({ canManage: true, webinar: null });
    await show();
    await settle(() => state.plan(plan, "Asia/Kolkata"));
    expect(calls(`POST ${PATH}`)).toEqual([{ title: "Safety", startsAt: "2026-12-30T10:00:00.000Z" }]);
  });

  it("reads nothing while the app is away, and drops an answer of an earlier sign-in", async () => {
    await show(false);
    expect(env.request).not.toHaveBeenCalled();
    let finish!: (value: unknown) => void;
    env.request.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    await show();
    env.client.generation = 2;
    await settle(() => finish(view()));
    expect(state.state).toBe(null);
  });
});

describe("stage", () => {
  const show = () => settle(() => root.render(createElement(StageProbe)));
  const speaker = { role: "speaker", sources: ["microphone"], applied: true, revision: 2 };

  it("gives the call the right to speak only when both servers say so, and never opens the microphone", async () => {
    answers[`GET ${STAGE}`] = stageOf({ role: "listener" });
    await show();
    expect(onSources).toHaveBeenLastCalledWith([]);
    answers[`POST ${STAGE}`] = stageOf(speaker);
    await settle(() => stage.act("accept_invite"));
    expect(onSources).toHaveBeenLastCalledWith([]); // the media server has not said yes
    answers[`GET ${STAGE}`] = stageOf(speaker);
    env.local = { ...env.local, permissions: { canPublish: true } };
    await show();
    expect(onSources).toHaveBeenLastCalledWith(["microphone"]);
    expect(env.local.setMicrophoneEnabled).not.toHaveBeenCalled();

    answers[`POST ${STAGE}`] = stageOf({ role: "listener" });
    await settle(() => stage.act("step_down"));
    expect(onSources).toHaveBeenLastCalledWith([]);
    expect(env.local.setMicrophoneEnabled).toHaveBeenCalledWith(false);
    expect(env.local.setMicrophoneEnabled).not.toHaveBeenCalledWith(true);
  });

  it("sends the version of the person, and reads again when it did not work", async () => {
    answers[`GET ${STAGE}`] = stageOf({ role: "listener", moderator: true }, { requests: [{ userId: "a", revision: 7 }] });
    await show();
    answers[`POST ${STAGE}`] = refusal(409, "The stage is full.");
    const before = calls(`GET ${STAGE}`).length;
    await settle(() => stage.act("approve", stage.view!.requests[0]));
    expect(calls(`POST ${STAGE}`)).toEqual([{ action: "approve", userId: "a", expectedRevision: 7 }]);
    expect(stage.problem).toBe("The stage is full.");
    expect(calls(`GET ${STAGE}`).length).toBe(before + 1);
  });

  it("says that a stage is gone only when there was one", async () => {
    answers[`GET ${STAGE}`] = refusal(404);
    await show();
    expect(stage.gone).toBe(false);
    answers[`GET ${STAGE}`] = stageOf({ role: "listener" });
    await settle(() => {}, STAGE_REFRESH_MS);
    answers[`GET ${STAGE}`] = refusal(404);
    await settle(() => {}, STAGE_REFRESH_MS);
    expect(stage).toMatchObject({ gone: true, view: null });
  });

  it("finds listeners by name and page by page", async () => {
    answers[`GET ${STAGE}/listeners`] = { listeners: [{ userId: "a", name: "Asha" }], next: "a" };
    answers[`GET ${STAGE}/listeners?after=a`] = { listeners: [{ userId: "b", name: "Bela" }], next: "" };
    answers[`GET ${STAGE}/listeners?q=be`] = refusal(403);
    await settle(() => root.render(createElement(ListenersProbe)));
    await settle(); // the first page is asked for after the first drawing
    await settle(() => listeners.more());
    expect(listeners.listeners.map(({ name }) => name)).toEqual(["Asha", "Bela"]);
    expect(listeners.hasMore).toBe(false);
    await settle(() => listeners.setQuery("be"));
    await settle(() => {}, 300); // it asks when the typing stops
    expect(listeners.listeners).toEqual([]);
    expect(listeners.problem).toBe("This is not available any more.");
  });
});
