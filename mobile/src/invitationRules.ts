// M11-T09.1: what an invitation is, who leads the company, and which roles a person may give. No look and no
// request, so old and new pages can share it.
export type { Invitation } from "./features/auth/useMyInvitations";

const rankOf: Record<string, number> = {
  founder: 7,
  ceo: 6,
  admin: 5,
  head: 4,
  manager: 3,
  finance: 3,
  member: 2,
  viewer: 1,
};

/** Only up to the own role, and only a founder makes a founder. */
export function grantableRoles(role: string) {
  return Object.keys(rankOf).filter(
    (r) =>
      rankOf[r] <= (rankOf[role] ?? 0) &&
      (r !== "founder" || role === "founder"),
  );
}

/** The company leaders: they add people and change access. */
export const isLeader = (role: string | undefined) => ["founder", "ceo", "admin"].includes(role ?? "");
