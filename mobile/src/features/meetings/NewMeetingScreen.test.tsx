// @vitest-environment happy-dom
// M9-T06: one form for one to one, a group, repeating and now. The strip names what is missing, nobody is dropped
// without a question, and a second try never makes a second meeting.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCompanyPeople } from "../../../../shared/communication/companyPeople";
import { clearMeetingDrafts } from "../../../../shared/communication/meetings";
import { NativeApiError } from "../../client";
import type { AppMessage } from "../shell/messages";
import { EditMeetingScreen } from "./EditMeetingScreen";
import { NewMeetingScreen, type NewMeetingScreenProps } from "./NewMeetingScreen";

const env = vi.hoisted(() => ({
  client: { generation: 1, request: vi.fn() },
  w: {} as any,
  say: vi.fn(),
  strip: null as { state: string } | null,
  router: { back: vi.fn(), replace: vi.fn(), canGoBack: vi.fn(() => true), dismissTo: vi.fn() },
  held: false,
  leave: (_options: { repeat: () => void }) => {},
  free: vi.fn(),
  keys: 0,
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
vi.mock("expo-router", () => ({
  router: env.router,
  usePreventRemove: (held: boolean, callback: typeof env.leave) => {
    env.held = held;
    env.leave = callback;
    return env.free;
  },
}));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../shareDocument", () => ({ shareDocument: vi.fn() }));
vi.mock("../shell/unsavedForm", () => ({ useAsksItself: () => {}, useUnsavedForm: () => () => {} }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: env.strip, retry: () => {} }) }));
vi.mock("../shell/PageFrame", () => ({
  isOffline: (strip: { state: string } | null) => strip?.state === "off",
  PageFrame: ({ title, children, strip }: { title: string; children?: ReactNode; strip?: ReactNode }) => (
    <main aria-label={title}>
      {children}
      <footer>{strip}</footer>
    </main>
  ),
}));
vi.mock("./useMeetingCalendar", () => ({ deviceTimeZone: () => "Asia/Kolkata" }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../ui/icons", () => {
  const Icon = () => null;
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, actions }: { open: boolean; title: string; children?: ReactNode; actions?: ReactNode }) =>
    open ? (
      <section role="dialog" aria-label={`Sheet ${title}`}>
        {children}
        {actions}
      </section>
    ) : null,
}));
vi.mock("../../ui/useMotion", () => ({
  useTextSize: () => ({ scale: 1, large: false }),
  useReduceMotion: () => true,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

const person = (id: string, name: string) => ({ id, name, title: "", role: "member", active: true });
const members: Record<string, string[]> = { tower: ["me", "aditi", "neha"], site: ["me", "aditi"], "aditi-dm": ["me", "aditi"] };
const saved = {
  id: "m", conversationId: "tower", organizerId: "me", title: "Site walk", description: "", kind: "recurring",
  timeZone: "Asia/Kolkata", localStart: "2026-12-17T10:00", durationMinutes: 30, reminderMinutes: 10, state: "scheduled",
  recurrence: { frequency: "weekly", interval: 1, byDay: ["TH"], count: 4 }, version: 3, canManage: true, invited: true,
  invitees: [
    { userId: "me", role: "organizer", response: "accepted" }, { userId: "aditi", role: "attendee", response: "accepted" },
    { userId: "left", role: "attendee", response: "accepted" },
  ],
  occurrences: ["17", "24", "31"].map((day) => ({
    id: `o${day}`, meetingId: "m", conversationId: "tower", recurrenceLocal: `2026-12-${day}T10:00`, localStart: `2026-12-${day}T10:00`,
    timeZone: "Asia/Kolkata", startAt: `2026-12-${day}T04:30:00Z`, endAt: `2026-12-${day}T05:00:00Z`, resolution: "exact",
    state: "scheduled", overridden: false, version: 1, sequence: 0,
  })),
};
let rooms: object[];
let answers: (path: string, body: any) => unknown;
let directory: () => unknown;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") }); // 11:30 am in India
  vi.clearAllMocks();
  clearMeetingDrafts();
  clearCompanyPeople();
  env.router.canGoBack.mockReturnValue(true);
  env.strip = null;
  env.keys = 0;
  rooms = [
    { id: "aditi-dm", kind: "dm", title: "Direct message", peerId: "aditi", peerName: "Aditi Rao" },
    { id: "tower", kind: "group", title: "Phoenix Tower" }, { id: "site", kind: "group", title: "Site team" },
  ];
  directory = () => ({ people: [] });
  answers = (path, body) => (path.endsWith("/conversations") ? { id: "made" } : { ...saved, kind: body.kind });
  env.client.request.mockReset().mockImplementation(async (path: string, method?: string, body?: unknown) => {
    if (method) return answers(path, body);
    if (path.includes("/connect/v2/search/people")) return directory();
    if (path.endsWith("/conversations")) return { conversations: rooms };
    if (path.includes("/conversations/"))
      return { members: (members[path.split("/").at(-1)!] ?? []).map((userId) => ({ userId, displayName: userId })) };
    return saved;
  });
  const me = person("me", "Rohan Mehta");
  env.w = {
    company: "c", foreground: true, session: { user: { id: "me" } }, refresh: vi.fn(async () => {}), conversations: rooms,
    work: {
      me, company: { id: "c", timezone: "Asia/Kolkata" },
      people: [me, person("aditi", "Aditi Rao"), person("neha", "Neha Kapoor"), person("dev", "Dev Kulkarni")],
    },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

/** Several requests follow each other. Only Date is not the real one. */
const answered = () => new Promise((resolve) => setTimeout(resolve, 5));
const render = (page: ReactNode) =>
  act(async () => {
    root.render(page);
    await answered();
  });
const show = (props: NewMeetingScreenProps = {}) => render(<NewMeetingScreen {...props} />);
/** The part with exactly this spoken label, or the first that begins with it. The last sheet lies on top. */
const find = (label: string) => {
  const all = [...host.querySelectorAll<HTMLElement>("[aria-label]")];
  return (
    all.findLast((one) => one.getAttribute("aria-label") === label) ??
    all.find((one) => one.getAttribute("aria-label")!.startsWith(`${label},`))
  );
};
const press = (label: string, times = 1) =>
  act(async () => {
    vi.setSystemTime(Date.now() + 500);
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    for (let i = 0; i < times; i++) button.click();
    await answered();
  });
const type = (label: string, value: string) =>
  act(async () => {
    const field = find(label) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const title = () => (find("Meeting title") as HTMLInputElement).value;
const note = () => host.querySelector("footer")!.textContent;
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;
const sent = (method = "POST") =>
  env.client.request.mock.calls.filter(([, one]) => one === method).map(([path, , body]) => [path, body]);
const choose = async (...names: string[]) => {
  await press("People");
  for (const name of names) await press(name);
  await press("Done");
};

describe("with several people", () => {
  it("names what is missing, then makes one meeting for a double tap", async () => {
    await show();
    expect(note()).toContain("People are missing");
    await choose("Aditi Rao", "Neha Kapoor");
    expect(note()).toContain("Title is missing");
    await type("Meeting title", "Slab pour planning");
    // Nothing more is missing: the app knows the chat
    expect(note()).not.toContain("missing");
    await press("Meeting chat");
    expect(find("Chat with only these people")).toBeDefined();
    // Only the chat in which both are
    expect(find("Phoenix Tower")).toBeDefined();
    expect(find("Site team")).toBeUndefined();
    await press("Phoenix Tower");
    await press("Tomorrow");
    expect(note()).toContain("Fri 25 Dec, 11:45 am, 30 min");
    await press("Schedule meeting", 2);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toEqual(["/companies/c/meetings", {
      conversationId: "tower", title: "Slab pour planning", description: "", kind: "one_time", timeZone: "Asia/Kolkata",
      durationMinutes: 30, inviteeIds: ["aditi", "neha"], localStart: "2026-12-25T11:45", reminderMinutes: 10, retryKey: "key-1",
    }]);
    expect(said()).toMatchObject({ kind: "done", title: "Meeting scheduled" });
    expect(env.free).toHaveBeenCalled();
    expect(env.router.back).toHaveBeenCalledOnce();
  });

  it("shows every colleague, also of other departments, and invites them", async () => {
    directory = () => ({ people: [{ id: "me", name: "Rohan Mehta" }, { id: "farida", name: "Farida Shaikh" }, { id: "omar", name: "Omar Ali" }] });
    await show();
    await type("Meeting title", "All together");
    await choose("Aditi Rao", "Farida Shaikh", "Omar Ali");
    await press("Tomorrow");
    await press("Schedule meeting");
    expect(sent().find(([path]) => path.endsWith("/conversations"))?.[1]).toMatchObject({ participantIds: ["aditi", "farida", "omar"] });
    expect(sent().at(-1)?.[1]).toMatchObject({ inviteeIds: ["aditi", "farida", "omar"] });
  });

  it("says that people are missing in the list when it did not load", async () => {
    directory = () => { throw new Error("Offline"); };
    await show();
    expect(host.textContent).toContain("Not all colleagues could be loaded. The list may be incomplete.");
    directory = () => ({ people: [{ id: "farida", name: "Farida Shaikh" }] });
    await press("Try again");
    expect(host.textContent).not.toContain("Not all colleagues");
    await choose("Farida Shaikh");
  });

  it("needs nobody of the company when guests can join, and then opens the link", async () => {
    await show();
    await type("Meeting title", "Offer for the client");
    expect(note()).toContain("People are missing");
    await press("Guests can join");
    expect(note()).not.toContain("missing");
    await press("Schedule meeting", 2);
    expect(sent()).toEqual([
      ["/companies/c/conversations", { kind: "group", title: "Meetings with guests", public: false, participantIds: [] }],
      ["/companies/c/meetings", expect.objectContaining({ conversationId: "made", inviteeIds: [] })],
    ]);
    expect(said()).toMatchObject({ kind: "done", detail: "Now share the link with your guests." });
    expect(env.router.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: "/meeting/[id]",
      params: { company: "c", id: "m", occurrence: "o17", panel: "link" },
    });
    expect(env.router.back).not.toHaveBeenCalled();
  });

  it("lets colleagues and guests come to the same meeting", async () => {
    await show();
    await choose("Aditi Rao");
    await press("Guests can join");
    await press("Schedule meeting");
    expect(sent()).toEqual([["/companies/c/meetings", expect.objectContaining({ conversationId: "aditi-dm", inviteeIds: ["aditi"] })]]);
    expect(env.router.replace).toHaveBeenCalledOnce();
  });

  it("sends nothing while something is missing or the time is over", async () => {
    await show();
    await press("Schedule meeting");
    expect(said()).toMatchObject({ kind: "missing", title: "2 things are missing or wrong", detail: "Choose at least one person, or let guests join." });
    await choose("Aditi Rao");
    await type("Meeting title", "Slab pour planning");
    await press("Starts");
    await press("Hour 9");
    await press("Done");
    expect(note()).toContain("This time is over");
    await press("Schedule meeting");
    expect(sent()).toEqual([]);
  });

  it("makes the chat with the meeting when these people have none, and nobody has to choose it", async () => {
    await show();
    await choose("Aditi Rao", "Dev Kulkarni");
    await type("Meeting title", "Slab pour planning");
    expect(find("Meeting chat")!.getAttribute("aria-label")).toContain("Chat with only these people");
    expect(sent()).toEqual([]);
    await press("Schedule meeting", 2);
    expect(sent().map(([path]) => path)).toEqual(["/companies/c/conversations", "/companies/c/meetings"]);
    expect(sent()[0][1]).toMatchObject({ kind: "group", title: "Aditi Rao, Dev Kulkarni", participantIds: ["aditi", "dev"] });
    expect(sent()[1][1]).toMatchObject({ conversationId: "made", inviteeIds: ["aditi", "dev"] });
  });

  it("keeps a person who is not in the chat, and says so", async () => {
    await show({ conversation: "site" });
    await choose("Aditi Rao", "Neha Kapoor");
    await type("Meeting title", "Slab pour planning");
    expect(host.textContent).toContain("Not all chosen people are in this chat. Choose another chat.");
    expect(find("People")!.getAttribute("aria-label")).toContain("Aditi Rao, Neha Kapoor");
    await press("Schedule meeting");
    expect(sent()).toEqual([]);
  });

  it("takes the chat that these people have already", async () => {
    await show();
    await choose("Aditi Rao", "Neha Kapoor");
    await type("Meeting title", "Slab pour planning");
    await press("Schedule meeting");
    expect(sent()).toHaveLength(1);
    expect(sent()[0][1]).toMatchObject({ conversationId: "tower", inviteeIds: ["aditi", "neha"] });
  });

  it("changes between one and several people without a question", async () => {
    await show({ conversation: "aditi-dm" });
    await choose("Neha Kapoor");
    expect(title()).toBe("");
    expect(find("Meeting chat")).toBeDefined();
    await choose("Neha Kapoor");
    expect(title()).toBe("Call with Aditi Rao");
    await press("Schedule meeting");
    expect(sent()[0][1]).toMatchObject({ conversationId: "aditi-dm", inviteeIds: ["aditi"] });
  });

  it("keeps the group chat where the form was opened, also with one person", async () => {
    await show({ conversation: "site" });
    await choose("Aditi Rao");
    await type("Meeting title", "Slab pour planning");
    await press("Schedule meeting");
    expect(sent().map(([, body]) => body)).toEqual([expect.objectContaining({ conversationId: "site", inviteeIds: ["aditi"] })]);
  });

  it("looks for another chat when the people change after the meeting was refused", async () => {
    await show();
    await choose("Aditi Rao", "Neha Kapoor");
    await type("Meeting title", "Slab pour planning");
    answers = (path) => {
      if (path.endsWith("/conversations")) return { id: "made" };
      throw new Error("Connection lost");
    };
    await press("Schedule meeting");
    await choose("Dev Kulkarni");
    expect(host.textContent).not.toContain("Not all chosen people are in this chat.");
    await press("Schedule meeting");
    expect(sent().at(-1)![1]).toMatchObject({ conversationId: "made", inviteeIds: ["aditi", "neha", "dev"] });
  });
});

describe("with one person", () => {
  it("fills in the title and uses the private chat", async () => {
    await show();
    expect(host.textContent).not.toContain("One to one");
    await choose("Aditi Rao");
    expect(find("Meeting chat")).toBeUndefined();
    expect(title()).toBe("Call with Aditi Rao");
    await press("Schedule meeting");
    expect(sent().map(([, body]) => body)).toEqual([
      expect.objectContaining({ conversationId: "aditi-dm", title: "Call with Aditi Rao", inviteeIds: ["aditi"] }),
    ]);
  });

  it("makes the private chat when there is none, and starts now", async () => {
    await show({ startNow: true });
    expect(find("Starts")).toBeUndefined();
    await choose("Neha Kapoor");
    expect(note()).toContain("Starts now, 30 min");
    await press("Start meeting");
    expect(sent()[0]).toEqual(["/companies/c/conversations", { kind: "dm", public: false, participantIds: ["neha"] }]);
    expect(sent()[1][1]).toMatchObject({ kind: "instant", conversationId: "made", callKind: "video" });
    expect(env.router.replace).toHaveBeenCalledWith({
      pathname: "/meeting/[id]", params: { company: "c", id: "m", occurrence: "o17", panel: "join" },
    });
  });

  it("is filled in from a private chat", async () => {
    await show({ conversation: "aditi-dm" });
    expect(title()).toBe("Call with Aditi Rao");
    expect(find("People")!.getAttribute("aria-label")).toContain("Aditi Rao");
    expect(env.held).toBe(false);
  });
});

describe("the text", () => {
  it("is kept when the page is left, and can be thrown away", async () => {
    await show();
    await type("Meeting title", "Slab pour planning");
    expect(env.held).toBe(true);
    const repeat = vi.fn();
    await act(async () => env.leave({ repeat }));
    expect(repeat).not.toHaveBeenCalled();
    await press("Leave");
    expect(repeat).toHaveBeenCalledOnce();
    await act(async () => root.render(null));
    await show();
    expect(title()).toBe("Slab pour planning");
    expect(host.textContent).toContain("You did not finish this meeting.");
    await press("Start a new meeting");
    expect(title()).toBe("");
    expect(host.textContent).not.toContain("You did not finish this meeting.");
  });

  it("is sent with the same key after a lost answer", async () => {
    await show({ conversation: "aditi-dm" });
    answers = () => {
      throw new Error("Connection lost");
    };
    await press("Schedule meeting");
    expect(said()).toMatchObject({ kind: "failed", title: "The meeting was not made" });
    answers = () => saved;
    await press("Schedule meeting");
    expect(sent().map(([, body]) => body.retryKey)).toEqual(["key-1", "key-1"]);
    expect(env.router.back).toHaveBeenCalledOnce();
  });

  it("stays without internet", async () => {
    env.strip = { state: "off" };
    await show({ conversation: "aditi-dm" });
    await press("Schedule meeting");
    expect(said()).toMatchObject({ kind: "failed", title: "No internet" });
    expect(sent()).toEqual([]);
  });
});

it("takes minutes, and tells the server only when they are not wanted", async () => {
  answers = () => saved;
  await show({ conversation: "aditi-dm" });
  expect(find("Take minutes")!.getAttribute("aria-checked")).toBe("true");
  await press("Schedule meeting");
  expect(sent()[0][1]).not.toHaveProperty("takeMinutes");
  await act(async () => root.render(null));
  env.client.request.mockClear();
  await show({ conversation: "aditi-dm" });
  await press("Take minutes");
  expect(host.textContent).toContain("This meeting is not written down.");
  await press("Schedule meeting");
  expect(sent()[0][1]).toMatchObject({ takeMinutes: false });
});

it("is not for a viewer", async () => {
  env.w.work.me.role = "viewer";
  await show();
  expect(host.textContent).toContain("You cannot plan meetings");
});

describe("edit", () => {
  const edit = () => render(<EditMeetingScreen meetingId="m" />);

  it("says what a change of a running series means, and sends only the change", async () => {
    await edit();
    expect(host.textContent).toContain("The change is for the next dates.");
    expect(find("People")!.getAttribute("aria-label")).toContain("(left the chat)");
    expect(note()).toContain("Nothing changed yet");
    await type("Meeting title", "Site walk, block B");
    await press("Save");
    expect(sent("PATCH")).toEqual([["/companies/c/meetings/m", { expectedVersion: 3, title: "Site walk, block B" }]]);
    expect(said()).toMatchObject({ kind: "done", title: "Meeting saved" });
    expect(env.router.back).toHaveBeenCalledOnce();
  });

  it("has the switch for minutes only when the server knows it, and sends only its change", async () => {
    await edit();
    expect(find("Take minutes")).toBeUndefined();
    await act(async () => root.render(null));
    env.client.request.mockImplementation(async (_path: string, method?: string) => (method ? saved : { ...saved, takeMinutes: true }));
    await edit();
    expect(find("Take minutes")!.getAttribute("aria-checked")).toBe("true");
    await press("Take minutes");
    await press("Save");
    expect(sent("PATCH")).toEqual([["/companies/c/meetings/m", { expectedVersion: 3, takeMinutes: false }]]);
  });

  it("loads the meeting again after somebody else changed it", async () => {
    await edit();
    await type("Meeting title", "Site walk, block B");
    answers = () => {
      throw new NativeApiError(409, "version_conflict", "stale");
    };
    await press("Save");
    expect(host.textContent).toContain("Somebody changed this meeting.");
    expect(env.router.back).not.toHaveBeenCalled();
    await press("Load again");
    expect(title()).toBe("Site walk");
  });

  it("is only for the organizer", async () => {
    env.client.request.mockResolvedValue({ ...saved, canManage: false });
    await edit();
    expect(host.textContent).toContain("You cannot change this meeting");
  });
});
