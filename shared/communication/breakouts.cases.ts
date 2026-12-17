import {
  breakoutErrorText,
  countdownText,
  isBreakoutNotice,
  joinCallPlace,
  parseBreakouts,
  parseGuestBreakout,
  placeChanged,
  readCallPlace,
  secondsLeft,
  splitIntoRooms,
  type BreakoutPerson,
  type BreakoutPlace,
} from "./breakouts";

const MAIN: BreakoutPlace = { place: "main", roomId: "", roomName: "", generation: 1 };
const ROOM: BreakoutPlace = { place: "room", roomId: "r1", roomName: "A", generation: 2 };
const refusal = (code: string, status = 409) => Object.assign(new Error(code), { code, status });
const person = (id: string, extra: Partial<BreakoutPerson> = {}): BreakoutPerson => ({
  kind: "member",
  id,
  name: id,
  role: "participant",
  roomId: "",
  inRoom: false,
  generation: 0,
  inCall: true,
  supported: true,
  ...extra,
});

/** Shared T042 cases, run by the web and the mobile test suites. */
export function registerBreakoutCases(it: any, expect: any) {
  it("parses the view, and treats anything unclear as the main room", () => {
    const v = parseBreakouts({
      changed: true,
      breakouts: {
        meetingId: "m",
        occurrenceId: "o",
        callId: "c",
        state: "open",
        generation: 2,
        version: 5,
        me: { place: "room", roomId: "r1", roomName: "A", generation: 3, canReturn: true },
        rooms: [{ id: "r1", name: "A" }, { name: "no id" }],
        people: [{ kind: "member", id: "u", name: "Uma", roomId: "r1", inRoom: true }, { kind: "robot", id: "x" }],
        announcements: [{ id: "n", text: "Hi", authorName: "Hana" }, { id: "empty" }],
      },
    })!;
    expect(v.me).toEqual({ place: "room", roomId: "r1", roomName: "A", generation: 3, canReturn: true });
    expect([v.rooms.length, v.people.length, v.announcements.length]).toEqual([1, 1, 1]);
    expect(v.people[0].supported).toBe(true);
    expect(parseBreakouts({ meetingId: "m", occurrenceId: "o", state: "open", me: { place: "room" } })!.me.place).toBe("main");
    expect(parseBreakouts({ state: "odd", meetingId: "m", occurrenceId: "o" })).toBeNull();
    expect(parseBreakouts(undefined)).toBeNull();
    expect(parseGuestBreakout(undefined)).toBeUndefined();
    expect(parseGuestBreakout({ place: "room", roomId: "r1", roomName: "A", generation: 4 })!.generation).toBe(4);
  });

  it("splits people evenly, leaves hosts in main and never a guest alone", () => {
    const people = [person("host", { role: "host" }), person("old", { supported: false }), person("a"), person("b"), person("c"), person("g", { kind: "guest" })];
    const rooms = splitIntoRooms(people, 2, [{ id: "r1", name: "Blue" }]);
    expect(rooms.map((r) => r.name)).toEqual(["Blue", "Room 2"]);
    expect(rooms[0].id).toBe("r1");
    expect(rooms.flatMap((r) => r.people.map((p) => p.id)).sort()).toEqual(["a", "b", "c", "g"]);
    const alone = splitIntoRooms([person("a"), person("g1", { kind: "guest" }), person("g2", { kind: "guest" })], 3);
    expect(alone[0].people.map((p) => p.id)).toEqual(["a", "g1", "g2"]);
    expect(splitIntoRooms([person("g", { kind: "guest" })], 2).every((r) => r.people.length === 0)).toBe(true);
  });

  it("counts down on the server's clock", () => {
    const view = { closesAt: "2026-12-17T10:01:30Z", serverTime: "2026-12-17T10:00:00Z" };
    expect(secondsLeft(view, 0)).toBe(90);
    expect(secondsLeft(view, 85500)).toBe(5);
    expect(secondsLeft(view, 999999)).toBe(0);
    expect(secondsLeft({ closesAt: null, serverTime: "" }, 0)).toBeNull();
    expect(countdownText(65)).toBe("Rooms close in 1:05");
  });

  it("reconnects only when the place is another one", () => {
    expect(placeChanged(undefined, MAIN)).toBe(false);
    expect(placeChanged(undefined, ROOM)).toBe(true);
    expect(placeChanged(ROOM, MAIN)).toBe(true);
    expect(placeChanged(ROOM, ROOM)).toBe(false);
    expect(placeChanged(ROOM, { ...ROOM, generation: 3 })).toBe(true);
    // A new assignment generation in the main room is the same connection.
    expect(placeChanged({ ...MAIN, generation: 4 }, MAIN)).toBe(false);
    expect(isBreakoutNotice("breakout_moved")).toBe(true);
    expect(isBreakoutNotice("muted")).toBe(false);
    expect(breakoutErrorText("unknown", "Retry.")).toBe("Retry.");
  });

  it("joins where the server says, waits out a move and follows a change", async () => {
    const places = [MAIN, ROOM, ROOM, ROOM];
    const asked: string[] = [];
    const waits: number[] = [];
    let moving = 1;
    const out = await joinCallPlace<string>({
      place: async () => places.shift() ?? ROOM,
      main: async (follows) => {
        asked.push(`main ${follows}`);
        throw refusal("breakout_assigned");
      },
      room: async (p) => {
        asked.push(p.roomId);
        if (moving-- > 0) throw refusal("breakout_moving");
        return "connected";
      },
      wait: async (ms) => void waits.push(ms),
    });
    expect(out).toEqual({ connection: "connected", place: ROOM });
    expect(asked).toEqual(["main true", "r1", "r1"]);
    expect(waits).toEqual([1000]);
  });

  it("asks an ordinary call for the main room as before, and stops on a real refusal", async () => {
    const follows: boolean[] = [];
    const none = await readCallPlace(async () => {
      throw refusal("not_found", 404);
    });
    expect(none).toEqual({ view: null, place: null });
    const out = await joinCallPlace<string>({
      place: async () => none.place,
      main: async (f) => {
        follows.push(f);
        return "main";
      },
      room: async () => "never",
    });
    expect([out.connection, out.place, follows]).toEqual(["main", null, [false]]);
    let calls = 0;
    const removed = joinCallPlace({
      place: async () => MAIN,
      main: async () => {
        calls++;
        throw refusal("meeting_removed", 403);
      },
      room: async () => "never",
    });
    await expect(removed).rejects.toThrow("meeting_removed");
    expect(calls).toBe(1);
    await expect(readCallPlace(async () => { throw refusal("down", 503); })).rejects.toThrow("down");
  });
}
