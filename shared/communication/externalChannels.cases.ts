// T052: shared external channel cases, run by web and mobile.
import {
  EXTERNAL_NOTICE_VERSION,
  ExternalRequestError,
  externalAuthorName,
  externalBadge,
  externalConsentPoints,
  externalGuestStateText,
  externalGuestsPath,
  externalInviteFromHash,
  externalInviteProblem,
  externalPaths,
  externalRequest,
  externalRevokePath,
  isExternalChannelHash,
  parseExternalFeature,
  parseExternalGuests,
  parseExternalInvitation,
  parseExternalMessages,
  parseExternalSession,
  parseIssuedInvitation,
  withExternalNames,
} from "./externalChannels";

type It = (name: string, run: () => void | Promise<void>) => void;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Expect = (value: unknown) => any;

const invitation = {
  company: "Acme",
  channel: "Launch",
  invitedBy: "Ada Admin",
  name: "Vera Vendor",
  organization: "Vendor Ltd",
  history: "from_acceptance",
  expiresAt: "2027-01-16T00:00:00Z",
};

export function registerExternalChannelCases(it: It, expect: Expect) {
  it("labels external authors wherever a name is resolved, and never renames a member", () => {
    const names = { u1: "Mia Member" };
    const out = withExternalNames(names, [
      { senderId: "u1", external: { name: "Impostor" } },
      { senderId: "xguest_1", external: { name: "Vera Vendor", organization: "Vendor Ltd" } },
      { senderId: "u2" },
      null,
    ]);
    expect(out).toEqual({ u1: "Mia Member", xguest_1: "Vera Vendor (External · Vendor Ltd)" });
    expect(names).toEqual({ u1: "Mia Member" });
    expect(withExternalNames(names, [{ senderId: "u1" }])).toBe(names);
    expect(externalBadge({ name: "V" })).toBe("External");
    expect(externalAuthorName({ name: "V" })).toBe("V (External)");
  });

  it("reads the flag fail closed", () => {
    expect(parseExternalFeature({ features: { externalChannels: true }, canManage: true })).toEqual({ on: true, canManage: true });
    for (const raw of [null, {}, { features: {} }, { features: { externalChannels: "true" } }, "x"])
      expect(parseExternalFeature(raw)).toEqual({ on: false, canManage: false });
  });

  it("parses guests and treats unknown states as ended", () => {
    const list = parseExternalGuests({
      guests: [
        { id: "a", name: "A", organization: "O", state: "active", expiresAt: "x" },
        { id: "b", name: "B", organization: "O", state: "something", endReason: "revoked" },
        { id: "", name: "C" },
        null,
      ],
      canManage: true,
    });
    expect(list.guests.map((g) => [g.id, g.state])).toEqual([["a", "active"], ["b", "ended"]]);
    expect(list.canManage).toBe(true);
    expect(list.canInvite).toBe(false);
    expect(externalGuestStateText(list.guests[1]!)).toBe("Access revoked");
    expect(externalGuestStateText({ ...list.guests[1]!, endReason: "new_reason" })).toBe("Access ended");
    expect(parseExternalGuests(undefined).guests).toEqual([]);
  });

  it("checks an invitation before it is sent and reads its link once", () => {
    expect(externalInviteProblem("", "O")).toContain("name");
    expect(externalInviteProblem("V", " ")).toContain("organization");
    expect(externalInviteProblem("V".repeat(61), "O")).toContain("60");
    expect(externalInviteProblem("Vera", "Vendor Ltd")).toBe("");
    expect(parseIssuedInvitation({ guest: { id: "a", name: "A" }, url: "https://h/#/external?invite=x" })!.url).toContain("#/external");
    expect(parseIssuedInvitation({ guest: { id: "a", name: "A" } })).toBe(null);
  });

  it("takes only a well-formed invitation from the address", () => {
    const token = "xgi_" + "a".repeat(64);
    expect(externalInviteFromHash(`#/external?invite=${token}`)).toBe(token);
    for (const hash of ["#/external", "#/external?invite=cmg_" + "a".repeat(64), `#/chat?invite=${token}`, `#/externals?invite=${token}`, ""])
      expect(externalInviteFromHash(hash)).toBe("");
    expect(isExternalChannelHash("#/external")).toBe(true);
    expect(isExternalChannelHash("#/externals")).toBe(false);
  });

  it("escapes ids and puts no scope into guest paths", () => {
    expect(externalGuestsPath("a/b")).toBe("/conversations/a%2Fb/external-guests");
    expect(externalRevokePath("c", "g?")).toBe("/conversations/c/external-guests/g%3F/revoke");
    expect(externalPaths.download("../x")).toBe("/external/media/..%2Fx/download");
    expect(externalPaths.messages(50, 7)).toBe("/external/messages?limit=50&before=7");
  });

  it("states every limit in the consent notice", () => {
    expect(EXTERNAL_NOTICE_VERSION).toBe(1);
    const recent = externalConsentPoints(parseExternalInvitation(invitation)!, "16 January").join(" ");
    for (const part of ["Vera Vendor", "labelled as external", "“Launch” only", "after you accept", "stays with Acme", "16 January"])
      expect(recent).toContain(part);
    const full = externalConsentPoints({ ...parseExternalInvitation(invitation)!, history: "full" }, "x").join(" ");
    expect(full).toContain("already posted");
    expect(parseExternalInvitation({ company: "Acme" })).toBe(null);
    expect(parseExternalSession({ channel: invitation, canPost: "yes" })!.canPost).toBe(false);
  });

  it("parses messages field by field", () => {
    const { messages, hasMore } = parseExternalMessages({
      messages: [
        { id: "m1", sequence: 1, author: { name: "Mia", kind: "member" }, body: "Hi", createdAt: "x", files: [{ id: "f", name: "a.txt", size: 3 }, {}], senderId: "u1" },
        { id: "m2", sequence: 2, author: { name: "Odd", kind: "admin" }, body: "x" },
        { id: "m3", author: {} },
        { id: "m4", sequence: 4, author: { name: "Mia", kind: "member" }, body: "", files: [], unavailableFiles: 2 },
      ],
      hasMore: true,
    });
    expect(hasMore).toBe(true);
    expect(messages.map((m) => [m.id, m.author.kind, m.files.length])).toEqual([["m1", "member", 1], ["m2", "member", 0], ["m4", "member", 0]]);
    expect(messages.map((m) => m.unavailableFiles)).toEqual([undefined, undefined, 2]);
    expect("senderId" in messages[0]!).toBe(false);
  });

  it("sends the cookie and reports refusals with their code", async () => {
    const calls: [string, RequestInit][] = [];
    const answer = (status: number, body: unknown) =>
      (async (url: string, init: RequestInit) => {
        calls.push([url, init]);
        return new Response(JSON.stringify(body), { status });
      }) as unknown as typeof fetch;
    expect(await externalRequest(answer(200, { ok: 1 }), "https://h", externalPaths.session)).toEqual({ ok: 1 });
    expect(calls[0]![0]).toBe("https://h/api/external/session");
    expect(calls[0]![1].credentials).toBe("include");
    const refused = await externalRequest<ExternalRequestError>(answer(401, { error: { code: "external_session_ended", message: "Ended." } }), "", externalPaths.send, { method: "POST", body: {} }).catch((e) => e);
    expect(refused instanceof ExternalRequestError).toBe(true);
    expect([refused.status, refused.code, refused.message]).toEqual([401, "external_session_ended", "Ended."]);
    const offline = await externalRequest<ExternalRequestError>((async () => { throw new TypeError("x"); }) as unknown as typeof fetch, "", externalPaths.session).catch((e) => e);
    expect(offline.code).toBe("network");
  });
}
