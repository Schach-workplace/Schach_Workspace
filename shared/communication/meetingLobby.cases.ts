import {
  canEnterNow,
  capacityProblem,
  lobbyErrorText,
  lobbyEntryName,
  lobbyPaths,
  lobbyQueue,
  lobbyYouText,
  parseMeetingLobby,
  prejoinFromFailure,
  seatsText,
  webCaptureMessage,
} from "./meetingLobby";

const VIEW = {
  lobby: { occurrenceId: "occ_1", locked: false, lobbyMode: "guests", capacity: 4, seatsTaken: 2, version: 3, canManage: true },
  you: { state: "host", canRequest: true },
  entries: [
    { id: "mlbe_1", kind: "member", userId: "u_alice", guest: false, state: "admitted", version: 2 },
    { id: "mlbe_2", kind: "member", userId: "u_peer", guest: false, state: "waiting", version: 1, requestedAt: "2026-12-16T10:00:00Z" },
    { id: "mgst_1", kind: "guest", displayName: "Sam Supplier", guest: true, state: "waiting", version: 1 },
    // A row that claims to be a member while flagged as a guest is dropped.
    { id: "mgst_2", kind: "member", displayName: "Impostor", guest: true, state: "waiting", version: 1 },
    { id: "bad", kind: "robot", guest: false, state: "waiting", version: 1 },
  ],
  pollAfterMs: 3000,
};

/** Shared T038 cases, run by the web and the mobile test suites. */
export function registerMeetingLobbyCases(it: any, expect: any) {
  it("parses the lobby view and drops malformed or mislabelled rows", () => {
    const lobby = parseMeetingLobby(VIEW)!;
    expect(lobby.lobby).toMatchObject({ occurrenceId: "occ_1", capacity: 4, seatsTaken: 2, canManage: true, locked: false });
    expect(lobby.entries.map((e) => e.id)).toEqual(["mlbe_1", "mlbe_2", "mgst_1"]);
    expect(lobby.entries[2]).toMatchObject({ kind: "guest", guest: true, displayName: "Sam Supplier" });
    expect(parseMeetingLobby({ lobby: VIEW.lobby, you: { state: "boss" } })).toBeNull();
    expect(parseMeetingLobby(null)).toBeNull();
  });

  it("preserves an explicit terminal reason and the installation capacity", () => {
    const lobby = parseMeetingLobby({
      ...VIEW,
      lobby: { ...VIEW.lobby, capacity: 10, maxCapacity: 10 },
      you: { state: "waiting", canRequest: false, endReason: "ended" },
      pollAfterMs: 0,
    })!;
    expect(lobby.pollAfterMs).toBe(0);
    expect(lobbyYouText(lobby.you, false)).toContain("ended");
    expect(lobby.lobby.maxCapacity).toBe(10);
    expect(capacityProblem(11, lobby.lobby.maxCapacity)).toContain("2 to 10");
    expect(capacityProblem(10, lobby.lobby.maxCapacity)).toBe("");
  });

  it("orders the host's queue and labels guests", () => {
    const lobby = parseMeetingLobby(VIEW)!;
    const { waiting, inMeeting } = lobbyQueue(lobby.entries);
    expect(waiting.map((e) => e.id)).toEqual(["mlbe_2", "mgst_1"]);
    expect(inMeeting.map((e) => e.id)).toEqual(["mlbe_1"]);
    const names = (id: string) => (id === "u_peer" ? "Peer" : "Someone");
    expect(waiting.map((e) => lobbyEntryName(e, names))).toEqual(["Peer", "Sam Supplier (guest)"]);
    expect(seatsText(lobby.lobby)).toBe("2 of 3 seats taken (one is held for the host)");
  });

  it("enters only when the server says host or admitted", () => {
    expect(canEnterNow({ state: "host", canRequest: true })).toBe(true);
    expect(canEnterNow({ state: "admitted", canRequest: true })).toBe(true);
    expect(canEnterNow({ state: "admitted", canRequest: false, endReason: "ended" })).toBe(false);
    for (const state of ["none", "waiting", "rejected", "removed", "left"] as const)
      expect(canEnterNow({ state, canRequest: true })).toBe(false);
    expect(lobbyYouText({ state: "none", canRequest: true }, true)).toMatch(/locked/);
    expect(lobbyYouText({ state: "waiting", canRequest: true }, false)).toMatch(/lobby/);
  });

  it("builds the lobby routes", () => {
    expect(lobbyPaths.view("c 1", "m1", "o/1")).toBe("/companies/c%201/meetings/m1/lobby?occurrenceId=o%2F1");
    expect(lobbyPaths.join("c1", "m1")).toBe("/companies/c1/meetings/m1/lobby/join");
    expect(lobbyPaths.decide("c1", "m1", "mgst_1", "admit")).toBe("/companies/c1/meetings/m1/lobby/mgst_1/admit");
    expect(lobbyPaths.lock("c1", "m1")).toBe("/companies/c1/meetings/m1/lobby/lock");
  });

  it("explains every admission refusal and bounds the capacity", () => {
    for (const code of ["meeting_full", "meeting_locked", "meeting_lobby_waiting", "lobby_request_limited"])
      expect(lobbyErrorText(code, "fallback")).not.toBe("fallback");
    expect(lobbyErrorText("something_else", "fallback")).toBe("fallback");
    expect(capacityProblem(1)).not.toBe("");
    expect(capacityProblem(151)).not.toBe("");
    expect(capacityProblem(2.5)).not.toBe("");
    expect(capacityProblem(25)).toBe("");
  });

  it("maps device failures: a microphone blocks, a camera degrades to audio", () => {
    const mic = prejoinFromFailure("video", "microphone", webCaptureMessage("NotAllowedError", "microphone"));
    expect(mic).toMatchObject({ ok: false, audioOnly: false });
    expect(mic.blocking).toMatch(/Microphone access is off/);
    const cam = prejoinFromFailure("video", "camera", webCaptureMessage("NotFoundError", "camera"));
    expect(cam).toMatchObject({ ok: true, audioOnly: true, blocking: "" });
    expect(cam.warning).toMatch(/No camera/);
    expect(prejoinFromFailure("audio", "camera", "x")).toMatchObject({ ok: false });
  });
}
