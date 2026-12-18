import { describe, expect, it } from "vitest";
import { workspaceLinkToken } from "../../shared/auth/workspaceLink";

const server = "https://workspace.example";
const token = "ab".repeat(32);

describe("signed-out Workspace email links", () => {
  it("accepts complete invitations and resets for the selected server", () => {
    expect(workspaceLinkToken(`${server}/#/invitation?token=${token}`, server, "invitation")).toBe(token);
    expect(workspaceLinkToken(`${server}/#/reset-password?token=${token}`, server, "reset-password")).toBe(token);
  });
  it.each([
    `https://other.example/#/invitation?token=${token}`,
    `https://someone@workspace.example/#/invitation?token=${token}`,
    `${server}/#/reset-password?token=${token}`,
    `${server}/join#/invitation?token=${token}`,
    `${server}/#/invitation?token=${token}&next=other`,
    `${server}/#/invitation?token=partial`,
  ])("rejects links outside the invitation contract", (link) => {
    expect(workspaceLinkToken(link, server, "invitation")).toBe("");
  });
});
