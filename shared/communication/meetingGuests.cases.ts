import {
  GUEST_INVITE_PREFIX,
  GuestRequestError,
  guestDisplayLabel,
  guestErrorText,
  guestInviteFromHash,
  guestLinkPaths,
  guestLinkProblem,
  guestLinkRequest,
  guestLinkShareable,
  guestNameProblem,
  guestPaths,
  guestRequest,
  guestStateLabel,
  isGuestIdentity,
  isGuestMeetingHash,
  parseGuestSession,
  parseIssuedGuestLink,
  parseMeetingGuests,
} from "./meetingGuests";

const INVITE = GUEST_INVITE_PREFIX + "0123456789abcdef".repeat(4);

/** Shared T037 cases, run by the web and the mobile test suites. */
export function registerMeetingGuestCases(it: any, expect: any) {
  it("reads only a well-formed invite from the join fragment", () => {
    expect(guestInviteFromHash(`#/meet?invite=${INVITE}`)).toBe(INVITE);
    expect(guestInviteFromHash(`#meet?invite=${INVITE}`)).toBe(INVITE);
    expect(guestInviteFromHash(`#/meet?invite=${INVITE.toUpperCase()}`)).toBe("");
    expect(guestInviteFromHash(`#/meet?invite=cri_${"a".repeat(64)}`)).toBe("");
    expect(guestInviteFromHash(`#/meet?invite=${INVITE}x`)).toBe("");
    expect(guestInviteFromHash(`#/invitation?token=${INVITE}`)).toBe("");
    expect(isGuestMeetingHash("#/meet")).toBe(true);
    expect(isGuestMeetingHash(`#/meet?invite=${INVITE}`)).toBe(true);
    expect(isGuestMeetingHash("#/chat")).toBe(false);
  });

  it("validates display names like the server", () => {
    expect(guestNameProblem("  Sam Supplier ")).toBe("");
    expect(guestNameProblem("   ")).not.toBe("");
    expect(guestNameProblem("n".repeat(61))).not.toBe("");
    expect(guestNameProblem("n".repeat(60))).toBe("");
    expect(guestNameProblem("bad\u0000name")).not.toBe("");
    expect(guestNameProblem("evil‮name")).not.toBe("");
  });

  it("builds link requests and bounds", () => {
    expect(guestLinkRequest({ occurrenceId: "o1", maxUses: 3, expiresInMinutes: null, label: "  Supplier " })).toEqual({
      occurrenceId: "o1",
      maxUses: 3,
      label: "Supplier",
    });
    expect(guestLinkRequest({ occurrenceId: "o1", maxUses: 1, expiresInMinutes: 60, label: "" })).toEqual({
      occurrenceId: "o1",
      maxUses: 1,
      expiresInMinutes: 60,
    });
    expect(guestLinkProblem(0, "")).not.toBe("");
    expect(guestLinkProblem(501, "")).not.toBe("");
    expect(guestLinkProblem(50, "x".repeat(80))).toBe("");
    expect(guestLinkProblem(1, "x".repeat(81))).not.toBe("");
    expect(guestLinkPaths.links("c 1", "m/1", "o1")).toBe("/companies/c%201/meetings/m%2F1/guest-links?occurrenceId=o1");
    expect(guestLinkPaths.admit("c", "m", "g")).toBe("/companies/c/meetings/m/guests/g/admit");
    // No guest path names a company or a meeting.
    for (const path of Object.values(guestPaths)) expect(path.startsWith("/meeting-guest/")).toBe(true);
  });

  it("parses an issued link only with a well-formed token", () => {
    const link = { id: "mgl_1", occurrenceId: "o1", label: "", state: "active", maxUses: 1, useCount: 0, expiresAt: "2027-01-01T00:00:00Z", createdAt: "2026-12-01T00:00:00Z" };
    expect(parseIssuedGuestLink({ link, token: INVITE, url: `https://x/#/meet?invite=${INVITE}` })?.token).toBe(INVITE);
    expect(parseIssuedGuestLink({ link, token: "cmg_short", url: "https://x" })).toBe(null);
    expect(parseIssuedGuestLink({ link: { ...link, state: "weird" }, token: INVITE, url: "https://x" })).toBe(null);
  });

  it("only allows sharing an issued active link with unspent uses and unexpired access", () => {
    const now = Date.parse("2026-12-22T09:00:00Z");
    const link = parseIssuedGuestLink({ link: { id: "mgl_1", occurrenceId: "o1", state: "active", maxUses: 2, useCount: 1, expiresAt: "2026-12-22T09:01:00Z" }, token: INVITE, url: `https://x/#/meet?invite=${INVITE}` })!.link;
    expect(guestLinkShareable(link, [], now)).toBe(true);
    expect(guestLinkShareable(link, [{ ...link, id: "other", state: "revoked" }], now)).toBe(true);
    expect(guestLinkShareable(link, [{ ...link, state: "revoked" }], now)).toBe(false);
    expect(guestLinkShareable(link, [{ ...link, useCount: 2 }], now)).toBe(false);
    expect(guestLinkShareable(link, [], now + 60_000)).toBe(false);
  });

  it("shows guests only when the server labelled them as guests", () => {
    const guests = parseMeetingGuests({
      guests: [
        { id: "g1", occurrenceId: "o1", displayName: "Sam", guest: true, state: "waiting", version: 1 },
        { id: "u1", occurrenceId: "o1", displayName: "Member", state: "admitted", version: 1 },
        { id: "g2", occurrenceId: "o1", displayName: "Ann", guest: true, state: "removed", endReason: "denied", version: 2 },
      ],
    });
    expect(guests.map((g: { id: string }) => g.id)).toEqual(["g1", "g2"]);
    expect(guestStateLabel(guests[0])).toBe("Waiting in the lobby");
    expect(guestStateLabel(guests[1])).toBe("Rejected");
    expect(guestStateLabel({ state: "ended", endReason: "meeting_cancelled" })).toBe("Access ended");
    // Who stayed until the end was not thrown out
    expect(guestStateLabel({ state: "removed", endReason: "meeting_ended" })).toBe("Access ended");
    expect(guestStateLabel({ state: "removed", endReason: "removed" })).toBe("Removed");
    expect(guestDisplayLabel("Sam")).toBe("Sam (guest)");
    expect(isGuestIdentity("guest.mgst_1.mggr_1")).toBe(true);
    expect(isGuestIdentity("usr_1.dev_1.grant_1")).toBe(false);
  });

  it("parses the guest's own session view", () => {
    const view = parseGuestSession({
      guest: { id: "g1", displayName: "Sam", state: "waiting", version: 1 },
      meeting: { title: "Review", organizerName: "Founder", companyName: "Acme", timeZone: "UTC", localStart: "2027-01-01T10:00", startAt: "2027-01-01T10:00:00Z", endAt: "2027-01-01T11:00:00Z", callActive: false },
      pollAfterMs: 1,
    });
    expect(view?.guest.state).toBe("waiting");
    expect(view?.pollAfterMs).toBe(3000);
    expect(parseGuestSession({ guest: { id: "g1" } })).toBe(null);
  });

  it("guest requests never use the member client and explain refusals", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ error: { code: "invite_unavailable", message: "x" } }), { status: 404 });
    }) as unknown as typeof fetch;
    let error: unknown;
    try {
      await guestRequest(fake, "https://api.example/", guestPaths.redeem, { method: "POST", body: { token: INVITE, displayName: "Sam" } });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(GuestRequestError);
    expect((error as GuestRequestError).code).toBe("invite_unavailable");
    expect((error as GuestRequestError).message).toBe(guestErrorText("invite_unavailable", ""));
    expect(calls[0].url).toBe("https://api.example/api/meeting-guest/redeem");
    expect(calls[0].init.credentials).toBe("include");
  });

  it("explains a call without members and an unconfigured join address", () => {
    expect(guestErrorText("meeting_host_absent", "x")).toMatch(/Nobody from the meeting is in the call/);
    expect(guestErrorText("guest_links_unconfigured", "x")).toMatch(/public address/);
  });

  it("explains a call service that does not answer", () => {
    expect(guestErrorText("call_provider_unavailable", "x")).toMatch(/call service is not answering/);
  });
}
