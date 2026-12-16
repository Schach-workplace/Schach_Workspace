// Connect 2.0 T020: join/leave, invitations and public bans. The web and
// mobile suites run these cases against the same implementation.
import type { RoomInvitation } from "./membership";

type Membership = typeof import("./membership");

const TOKEN = "cri_" + "0123456789abcdef".repeat(4);

const invitation = (id: string, extra: Partial<RoomInvitation> = {}): RoomInvitation => ({
  id,
  conversationId: "room-" + id,
  inviteeId: "bob",
  invitedBy: "olivia",
  status: "pending",
  createdAt: "2026-12-16T10:00:00Z",
  expiresAt: "2026-12-23T10:00:00Z",
  ...extra,
});

export function registerMembershipCases(it: any, expect: any, membership: Membership) {
  it("offers membership actions only from the server's T020 permissions", () => {
    const publicRoom = { kind: "channel", public: true };
    expect(membership.membershipActions({ join: true, joined: false }, publicRoom)).toEqual({
      joined: false,
      canJoin: true,
      canLeave: false,
      canInvite: false,
      canBan: false,
      canSetHistoryVisibility: false,
      canSetHistoryFromJoin: false,
      canSetHistoryFull: false,
    });
    expect(
      membership.membershipActions(
        { leave: true, joined: true, ban: true, setHistoryVisibility: true, invite: true },
        publicRoom,
      ),
    ).toEqual({
      joined: true,
      canJoin: false,
      canLeave: true,
      // Public channels are joined, never invited to.
      canInvite: false,
      canBan: true,
      canSetHistoryVisibility: true,
      // An older T020 server only reported the owner's right (to from_join).
      canSetHistoryFromJoin: true,
      canSetHistoryFull: false,
    });
    const privateRoom = { kind: "channel", public: false };
    const priv = membership.membershipActions({ invite: true, leave: true, joined: true, ban: true }, privateRoom);
    expect([priv.canInvite, priv.canLeave, priv.canBan]).toEqual([true, true, false]);
    // A DM is never left; an archived channel is never joined.
    expect(membership.membershipActions({ leave: true, joined: true }, { kind: "dm" }).canLeave).toBe(false);
    expect(membership.membershipActions({ join: true }, { ...publicRoom, archived: true }).canJoin).toBe(false);
  });

  it("offers each history visibility direction only when the server allows it (T002.01)", () => {
    const publicRoom = { kind: "channel", public: true };
    // A channel owner: may switch to from_join, but only leadership goes back to full.
    const owner = membership.membershipActions(
      { joined: true, setHistoryVisibility: true, setHistoryFromJoin: true, setHistoryFull: false },
      publicRoom,
    );
    expect(membership.showHistoryVisibilityControl(owner, "full")).toBe(true);
    expect(membership.showHistoryVisibilityControl(owner, "from_join")).toBe(false);
    expect(membership.canChooseHistoryVisibility(owner, "full")).toBe(false);
    const admin = membership.membershipActions(
      { joined: true, setHistoryVisibility: true, setHistoryFromJoin: true, setHistoryFull: true },
      publicRoom,
    );
    expect(membership.showHistoryVisibilityControl(admin, "from_join")).toBe(true);
    expect(membership.canChooseHistoryVisibility(admin, "full")).toBe(true);
    // Private rooms have no visibility setting.
    const priv = membership.membershipActions({ joined: true, setHistoryFromJoin: true, setHistoryFull: true }, { kind: "channel" });
    expect(priv.canSetHistoryVisibility).toBe(false);
  });

  it("treats an older server (no T020 keys) as joined and offers nothing new", () => {
    expect(membership.membershipActions({ manage: true }, { kind: "channel", public: true })).toEqual({
      joined: true,
      canJoin: false,
      canLeave: false,
      canInvite: false,
      canBan: false,
      canSetHistoryVisibility: false,
      canSetHistoryFromJoin: false,
      canSetHistoryFull: false,
    });
    expect(membership.membershipActions(undefined).joined).toBe(true);
  });

  it("reads history visibility with full as the default (T002.01)", () => {
    expect(membership.historyVisibilityOf({ historyVisibility: "from_join" })).toBe("from_join");
    expect(membership.historyVisibilityOf({})).toBe("full");
    expect(membership.historyVisibilityOf(undefined)).toBe("full");
    expect(membership.historyVisibilityOf({ historyVisibility: "bogus" })).toBe("full");
    expect(membership.visibilityChangeOpensHistory("from_join", "full")).toBe(true);
    expect(membership.visibilityChangeOpensHistory("full", "from_join")).toBe(false);
    expect(membership.historyRuleText({ kind: "channel", public: true, historyVisibility: "from_join" })).toContain(
      "rejoin",
    );
    expect(membership.historyRuleText({ kind: "channel", public: false })).toContain("full history");
    expect(membership.historyRuleText({ kind: "group", public: false })).toContain("full history");
  });

  it("requires an owner to hand over before leaving (T020.03)", () => {
    const members = [
      { userId: "olivia", role: "owner" },
      { userId: "bob", role: "member" },
      { userId: "vera", role: "viewer" },
    ];
    expect(membership.planLeave({ userId: "bob", role: "member" }, members)).toEqual({ body: {} });
    expect(membership.planLeave({ userId: "olivia", role: "owner" }, members)).toEqual({
      body: {},
      blocked: "choose_new_owner",
    });
    expect(membership.planLeave({ userId: "olivia", role: "owner" }, members, "vera").blocked).toBe(
      "choose_new_owner",
    );
    expect(membership.planLeave({ userId: "olivia", role: "owner" }, members, "bob")).toEqual({
      body: { transferTo: "bob" },
    });
    expect(
      membership.planLeave({ userId: "olivia", role: "owner" }, [{ userId: "olivia", role: "owner" }]).blocked,
    ).toBe("no_other_member");
    expect(membership.ownerCandidates("olivia", members).map((m) => m.userId)).toEqual(["bob"]);
  });

  it("builds invitation links with the token in the fragment and parses them back", () => {
    const link = membership.roomInvitationLink("https://app.example.com/", "cmp_1", TOKEN);
    expect(link).toBe(`https://app.example.com/#connect?company=cmp_1&roomInvite=${TOKEN}`);
    // The token is never in the part of the URL a browser sends to a server.
    expect(link.split("#")[0]).not.toContain(TOKEN);
    expect(membership.parseRoomInvitation(link)).toEqual({ token: TOKEN, companyId: "cmp_1" });
    expect(membership.parseRoomInvitation(`#/connect?roomInvite=${TOKEN}`)).toEqual({ token: TOKEN });
    expect(membership.parseRoomInvitation("  " + TOKEN + " ")).toEqual({ token: TOKEN });
    for (const bad of [
      "",
      "cri_short",
      TOKEN.toUpperCase(),
      "https://x/connect?roomInvite=" + TOKEN,
      "#connect?roomInvite=abc",
      `#tasks?roomInvite=${TOKEN}`,
    ]) {
      expect(membership.parseRoomInvitation(bad)).toBeNull();
    }
    expect(membership.isRoomInvitationToken(TOKEN)).toBe(true);
  });

  it("lists only pending, unexpired invitations, newest first", () => {
    const now = new Date("2026-12-17T00:00:00Z");
    const rows = [
      invitation("a", { createdAt: "2026-12-15T00:00:00Z" }),
      invitation("b", { createdAt: "2026-12-16T00:00:00Z" }),
      invitation("c", { status: "revoked" }),
      invitation("d", { expiresAt: "2026-12-16T23:59:59Z" }),
    ];
    expect(membership.pendingInvitations(rows, now).map((r) => r.id)).toEqual(["b", "a"]);
  });

  it("maps T020 error codes to messages and leaves others to the server", () => {
    expect(membership.membershipErrorText("room_banned")).toContain("banned");
    expect(membership.membershipErrorText("owner_transfer_required")).toContain("new owner");
    expect(membership.membershipErrorText("invitation_unavailable")).toContain("expired");
    expect(membership.membershipErrorText("not_found")).toBeUndefined();
  });

  it("keeps the invitation cache per company and user and clears it", () => {
    membership.rememberRoomInvitations("company-a", "bob", [invitation("a")]);
    expect(membership.rememberedRoomInvitations("company-a", "bob").map((r) => r.id)).toEqual(["a"]);
    expect(membership.rememberedRoomInvitations("company-b", "bob")).toEqual([]);
    expect(membership.rememberedRoomInvitations("company-a", "carol")).toEqual([]);
    membership.clearRoomInvitationCache();
    expect(membership.rememberedRoomInvitations("company-a", "bob")).toEqual([]);
  });
}
