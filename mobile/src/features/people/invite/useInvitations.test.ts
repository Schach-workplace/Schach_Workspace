// @vitest-environment happy-dom
// U-PEOPLE-05: send, send again, withdraw, and what happens when no answer comes.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { inviteErrorText, useInvitations, type InviteAnswer } from "./useInvitations";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  retry: vi.fn(),
  read: {} as any,
  current: true,
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../../client", () => ({ client: { request: env.request } }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({ company: "c", work: { me: { role: "admin" } } }) }));
vi.mock("../../../execution", () => ({
  useExecutionRead: () => env.read,
  useExecutionMutation: vi.fn(),
  useExecutionGuard: () => () => () => env.current,
}));

const fields = { email: " New@example.test ", title: " Engineer ", capacityInput: "40", role: "member", departmentId: "" };
const open = { id: "i1", email: "old@example.test", role: "member", title: "", invitedByName: "", status: "pending", expiresAt: "2027-01-01" };
const answered = (status: number, code = "", message = "Server words") => Object.assign(new Error(message), { status, code });

let root: Root;
let hook: ReturnType<typeof useInvitations>;
function Probe() {
  const value = useInvitations();
  useLayoutEffect(() => {
    hook = value;
  });
  return null;
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  env.current = true;
  env.read = { data: { invitations: [open], available: true }, ready: true, retry: env.retry };
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
});
afterEach(() => act(async () => root.unmount()));

async function run(what: () => Promise<InviteAnswer>) {
  let answer: InviteAnswer = null;
  await act(async () => {
    answer = await what();
  });
  return answer as InviteAnswer;
}
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");

it("sends an invitation with clean words, and reads the list again", async () => {
  env.request.mockResolvedValue({});
  expect(await run(() => hook.send(fields))).toMatchObject({ kind: "done" });
  expect(env.request.mock.calls).toEqual([
    [
      "/companies/c/invitations",
      "POST",
      { email: "New@example.test", role: "member", departmentId: "", title: "Engineer", capacityHours: 40 },
    ],
  ]);
  expect(env.retry).toHaveBeenCalledOnce();
});

it("sends again and withdraws one invitation", async () => {
  env.request.mockResolvedValue({});
  expect(await run(() => hook.again(open))).toMatchObject({ kind: "done" });
  expect(await run(() => hook.withdraw(open))).toMatchObject({ kind: "done" });
  expect(env.request.mock.calls.map(([path]) => path)).toEqual([
    "/companies/c/invitations/i1/resend",
    "/companies/c/invitations/i1/revoke",
  ]);
});

it("sends only once for a double tap, and nothing before the list is there", async () => {
  env.request.mockResolvedValue({});
  await act(async () => {
    await Promise.all([hook.send(fields), hook.send(fields)]);
  });
  expect(posts()).toHaveLength(1);
  env.read = { data: undefined, ready: false, retry: env.retry };
  await act(async () => root.render(createElement(Probe)));
  expect(hook.state).toBe("loading");
  expect(await run(() => hook.send(fields))).toBeNull();
  expect(posts()).toHaveLength(1);
});

it("looks at the list when no answer came: sent is sent", async () => {
  env.request
    .mockRejectedValueOnce(answered(0))
    .mockResolvedValueOnce({ invitations: [open, { ...open, id: "i2", email: "new@example.test" }] });
  expect(await run(() => hook.send(fields))).toMatchObject({ kind: "done" });
  expect(posts()).toHaveLength(1);
  expect(hook.lost).toBeNull();
});

it("sends nothing twice while it does not know: first it looks", async () => {
  env.request.mockRejectedValue(answered(0));
  expect(await run(() => hook.again(open))).toMatchObject({ kind: "lost" });
  expect(hook.lost).toMatchObject({ kind: "again" });
  // Any button now only looks
  expect(await run(() => hook.again(open))).toMatchObject({ kind: "lost" });
  expect(posts()).toHaveLength(1);
  env.request.mockResolvedValue({ invitations: [{ ...open, expiresAt: "2027-01-15" }] });
  expect(await run(() => hook.check())).toMatchObject({ kind: "done" });
  expect(posts()).toHaveLength(1);
  expect(hook.lost).toBeNull();
});

it("can send again after the list shows that nothing was sent", async () => {
  env.request.mockRejectedValueOnce(answered(500)).mockResolvedValueOnce({ invitations: [open] });
  expect(await run(() => hook.send(fields))).toMatchObject({ kind: "failed" });
  env.request.mockResolvedValue({});
  expect(await run(() => hook.send(fields))).toMatchObject({ kind: "done" });
  expect(posts()).toHaveLength(2);
});

it("remembers a request that the app left behind", async () => {
  env.request.mockImplementationOnce(async () => {
    env.current = false;
    throw new Error("Aborted");
  });
  expect(await run(() => hook.send(fields))).toBeNull();
  expect(hook.lost).toMatchObject({ kind: "send" });
});

it("does not look when the server said no", async () => {
  for (const error of [answered(422), answered(429), answered(503, "email_unavailable")]) {
    env.request.mockReset().mockRejectedValue(error);
    expect(await run(() => hook.send(fields))).toMatchObject({ kind: "failed", error });
    expect(env.request).toHaveBeenCalledOnce();
  }
});

it("has clear words for each refusal", () => {
  expect(inviteErrorText(answered(429))).toBe("Too many invitations were sent. Try again in 15 minutes.");
  expect(inviteErrorText(answered(503, "email_unavailable"))).toBe("Your server cannot send email yet. Nothing was sent.");
  expect(inviteErrorText(answered(422, "validation", "Only a pending invitation can be withdrawn."))).toBe(
    "This invitation was answered or changed already.",
  );
  expect(inviteErrorText(answered(404))).toBe("This invitation was answered or changed already.");
  expect(inviteErrorText(answered(422, "validation", "Enter a valid email address."))).toBe("Enter a valid email address.");
  expect(inviteErrorText(answered(500))).toBe("Nothing was sent. Check your internet, then try again.");
});
