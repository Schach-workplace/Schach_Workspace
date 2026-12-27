// @vitest-environment happy-dom
// C-GUEST-02, C-GUEST-04 (M9-T14): the card for host and co-hosts, with the rules behind it (useKnocks).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LobbyEntry } from "../../../../../shared/communication/meetingLobby";
import { NativeApiError } from "../../../client";
import type { AppMessage } from "../../shell/messages";
import { KnockCard } from "./KnockCard";
import { useKnocks, type KnocksOptions } from "./useKnocks";
import { WaitingNotice } from "./WaitingNotice";

const env = vi.hoisted(() => ({ request: vi.fn(), say: vi.fn(), play: vi.fn(), vibrate: vi.fn() }));
vi.mock("../../../client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { NativeApiError, client: { request: env.request } };
});
vi.mock("expo-audio", () => ({ createAudioPlayer: () => ({ play: env.play, pause: () => {}, remove: () => {} }) }));
vi.mock("../../calls/engine/ringToneSound", () => ({ ringToneFile: async () => "file:///tone.wav" }));
vi.mock("../../calls/parts/callTime", () => ({ firstName: (name: string) => name.split(" ")[0] }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Vibration: { vibrate: env.vibrate },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
  };
});

const kiran: LobbyEntry = {
  id: "g1", kind: "guest", guest: true, displayName: "Kiran Shetty", state: "waiting", version: 1, requests: 1,
  requestedAt: "2026-12-24T10:00:00Z",
};
const neha: LobbyEntry = {
  id: "e1", kind: "member", guest: false, userId: "neha", state: "waiting", version: 4, requestedAt: "2026-12-24T09:59:00Z",
};
const off = { session: null };
const on = (canStop = true) => ({ session: { id: "s1", state: "active", canStop } });

let entries: LobbyEntry[];
let captions: unknown;
let decide: (path: string, body: any) => unknown;
const refresh = vi.fn(async () => {});
const onSeats = vi.fn();
const onSeeAll = vi.fn();
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST").map(([path]) => String(path).split("/m/")[1] ?? path);
const said = () => env.say.mock.lastCall?.[0] as AppMessage | undefined;

let root: Root;
let host: HTMLElement;
let folded: readonly string[];
function Page({ manages = true, presenting, ...more }: { manages?: boolean; presenting?: boolean } & Partial<KnocksOptions>) {
  const lobby = {
    host: manages,
    waiting: entries.filter(({ state }) => state === "waiting"),
    lobby: { entries } as KnocksOptions["lobby"]["lobby"],
    refresh,
  };
  const asking = useKnocks({
    company: "co", meetingId: "m", occurrenceId: "o", lobby, nameOf: () => "Neha Kapoor", callId: "c1", inRoom: () => null, ...more,
  });
  return (
    <>
      <span data-testid="folded">{asking.folded.join()}</span>
      <KnockCard asking={asking} presenting={presenting} onSeats={onSeats} onSeeAll={onSeeAll} />
    </>
  );
}
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const show = async (props: Parameters<typeof Page>[0] = {}) => {
  await act(async () => root.render(<Page {...props} />));
  await pass(0);
  folded = (host.querySelector('[data-testid="folded"]')?.textContent ?? "").split(",").filter(Boolean);
};
const card = () => host.querySelector('[data-testid="knock-card"]');
const cover = () => host.querySelector('[data-testid="knock-gone"]');
const button = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("button, [role=button]")].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent) === label,
  );
const tap = async (label: string) => {
  await act(async () => {
    const one = button(label);
    if (!one) throw new Error(`Nothing says "${label}" in ${host.textContent}`);
    one.click();
    // The clock goes on, so that the next tap is not a double tap
    await vi.advanceTimersByTimeAsync(500);
  });
  await pass(0);
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T10:01:00Z") });
  vi.clearAllMocks();
  entries = [kiran];
  captions = off;
  decide = (path) => {
    const state = path.endsWith("/admit") ? "admitted" : "removed";
    return { entry: { ...kiran, state, version: 2 } };
  };
  env.request.mockImplementation(async (path: string, method?: string, body?: unknown) => {
    if (path.endsWith("/captions")) return captions;
    if (method === "POST") return decide(path, body);
    return {
      lobby: { occurrenceId: "o", capacity: 10, seatsTaken: 2, version: 1, canManage: true },
      you: { state: "host", canRequest: true },
      entries,
    };
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("C-GUEST-02: who sees the card, and one answer", () => {
  it("is not there for a participant", async () => {
    await show({ manages: false });
    expect(card()).toBeNull();
    expect(folded).toEqual([]);
    expect(env.vibrate).not.toHaveBeenCalled();
  });

  it("says the name and has both buttons with the name", async () => {
    await show();
    expect(host.querySelector("[role=alert]")?.textContent).toContain("Kiran Shetty wants to join");
    expect(host.textContent).toContain("Guest from outside your company");
    expect(button("Reject Kiran Shetty")).toBeTruthy();
    expect(button("Approve Kiran Shetty")).toBeTruthy();
  });

  it("sends one request, also with many taps on a slow network, and closes with a word", async () => {
    let receive: (value: unknown) => void = () => {};
    decide = () =>
      new Promise((resolve) => {
        receive = resolve;
      });
    await show();
    await tap("Approve Kiran Shetty");
    await tap("Approve Kiran Shetty");
    await tap("Reject Kiran Shetty");
    expect(posts()).toEqual(["lobby/g1/admit"]);
    await act(async () => receive({ entry: { ...kiran, state: "admitted", version: 2 } }));
    await pass(0);
    expect(card()).toBeNull();
    expect(said()).toMatchObject({ kind: "working", title: "Kiran is joining" });
    expect(refresh).toHaveBeenCalled();
  });

  it("says that another host was faster", async () => {
    decide = () => {
      entries = [{ ...kiran, state: "admitted", version: 2 }];
      throw new NativeApiError(409, "guest_not_waiting", "");
    };
    await show();
    await tap("Reject Kiran Shetty");
    expect(card()).toBeNull();
    expect(said()?.title).toBe("Someone already let Kiran in");
  });

  it("says it also when nobody tapped here", async () => {
    await show();
    entries = [{ ...kiran, state: "admitted", version: 2 }];
    await show();
    expect(card()).toBeNull();
    expect(said()?.title).toBe("Someone already let Kiran in");
  });

  it("keeps the card when the answer was not sent", async () => {
    decide = () => {
      throw new Error("Network request failed");
    };
    await show();
    await tap("Approve Kiran Shetty");
    expect(card()?.textContent).toContain("Your answer was not sent.");
    decide = () => ({ entry: { ...kiran, state: "admitted", version: 2 } });
    await tap("Approve Kiran Shetty");
    expect(card()).toBeNull();
  });

  it("leads to the seats when the meeting is full", async () => {
    decide = () => {
      throw new NativeApiError(409, "meeting_full", "");
    };
    await show();
    await tap("Approve Kiran Shetty");
    expect(card()?.textContent).toContain("The meeting is full.");
    await tap("Add seats");
    expect(onSeats).toHaveBeenCalledTimes(1);
  });
});

describe("C-GUEST-04: captions are on", () => {
  it("must be turned off before a guest comes in", async () => {
    captions = on();
    decide = (path) => {
      if (!path.endsWith("/captions/stop")) return { entry: { ...kiran, state: "admitted", version: 2 } };
      captions = off;
      return { session: null };
    };
    await show();
    await tap("Approve Kiran Shetty");
    expect(posts()).toEqual([]);
    expect(card()?.textContent).toContain("Captions are on. Turn them off to let Kiran in.");
    await tap("Turn off captions and approve Kiran Shetty");
    expect(posts()).toEqual([expect.stringMatching(/captions\/stop$/), "lobby/g1/admit"]);
    expect(said()?.title).toBe("Kiran is joining");
  });

  it("offers nothing that this host may not do", async () => {
    captions = on(false);
    await show();
    await tap("Approve Kiran Shetty");
    expect(card()?.textContent).toContain("The person who started them must turn them off");
    expect(button("Turn off captions and approve Kiran Shetty")).toBeUndefined();
  });

  it("does not matter for a colleague", async () => {
    entries = [neha];
    captions = on();
    await show();
    await tap("Approve Neha Kapoor");
    expect(posts()).toEqual(["lobby/e1/admit"]);
  });
});

describe("several people, folding and sound", () => {
  it("shows the oldest first and the others as a number", async () => {
    entries = [kiran, neha];
    await show();
    expect(card()?.textContent).toContain("Neha Kapoor wants to join");
    expect(card()?.textContent).toContain("From your company");
    expect(card()?.textContent).not.toContain("Guest");
    await tap("1 more person is waiting");
    expect(onSeeAll).toHaveBeenCalled();
  });

  it("takes the taps that come just after it folded away, so that they do not turn the own camera off", async () => {
    await show();
    await pass(14_900);
    expect([!!card(), !!cover()]).toEqual([true, false]);
    await pass(200);
    expect([!!card(), !!cover()]).toEqual([false, true]);
    await pass(700);
    expect([!!card(), !!cover()]).toEqual([false, false]);
  });

  it("folds away after 15 seconds and comes back for a new person, with one sound for each", async () => {
    await show();
    expect(env.vibrate).toHaveBeenCalledTimes(1);
    expect(env.play).toHaveBeenCalledTimes(1);
    await pass(14_000);
    await show();
    expect(card()).toBeTruthy();
    await pass(1500);
    await show();
    expect(card()).toBeNull();
    expect(folded).toEqual(["g1"]);
    expect(env.vibrate).toHaveBeenCalledTimes(1);
    entries = [kiran, neha];
    await show();
    expect(card()).toBeTruthy();
    expect(folded).toEqual([]);
    expect(env.vibrate).toHaveBeenCalledTimes(2);
  });

  it("makes no sound before the meeting", async () => {
    await show({ callId: undefined });
    expect(card()).toBeTruthy();
    expect(env.vibrate).not.toHaveBeenCalled();
  });
});

describe("the result", () => {
  it("says joined only when the guest is in the room, with the real microphone", async () => {
    await show();
    await tap("Approve Kiran Shetty");
    expect(env.say).toHaveBeenCalledTimes(1);
    await show({ inRoom: () => ({ microphone: true }) });
    expect(said()).toMatchObject({ kind: "done", title: "Kiran joined", detail: "Guest, microphone on." });
    expect(env.say).toHaveBeenCalledTimes(2);
  });

  it("offers Undo for a guest, and takes the no back", async () => {
    await show();
    await tap("Reject Kiran Shetty");
    expect(said()).toMatchObject({ kind: "refused", title: "Kiran was not let in", detail: "Kiran can ask one more time." });
    decide = () => ({ guest: { ...kiran, version: 3, occurrenceId: "o", createdAt: kiran.requestedAt } });
    await act(async () => said()?.action?.onPress());
    await pass(0);
    expect(env.request).toHaveBeenCalledWith("/companies/co/meetings/m/guests/g1/undo", "POST", { expectedVersion: 2 });
    expect(said()).toMatchObject({ kind: "done", title: "Kiran is waiting again" });
  });

  it("offers no Undo for a colleague and on an older server", async () => {
    entries = [neha];
    await show();
    await tap("Reject Neha Kapoor");
    expect(said()?.action).toBeUndefined();
    entries = [{ ...kiran, requests: undefined }];
    await show();
    await tap("Reject Kiran Shetty");
    expect(said()?.action).toBeUndefined();
  });

  it("says asking again, and that the second no is the last", async () => {
    entries = [{ ...kiran, requests: 2 }];
    await show();
    expect(card()?.textContent).toContain("Guest, asking again");
    await tap("Reject Kiran Shetty");
    expect(said()?.detail).toBe("Kiran cannot ask again with this link.");
  });
});

it("tells on the page of the meeting how many people wait", async () => {
  const see = vi.fn();
  await act(async () => root.render(<WaitingNotice count={0} onSee={see} />));
  expect(host.textContent).toBe("");
  await act(async () => root.render(<WaitingNotice count={2} onSee={see} />));
  expect(host.textContent).toContain("2 people are waiting to join");
  await tap("See who is waiting, 2");
  expect(see).toHaveBeenCalledTimes(1);
});
