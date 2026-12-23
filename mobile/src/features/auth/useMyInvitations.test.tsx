// @vitest-environment happy-dom
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMyInvitations, type Invitation } from "./useMyInvitations";

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../client", () => ({ client: { request: env.request } }));

const invitation = (id: string): Invitation => ({
  id,
  email: "me@example.test",
  role: "member",
  title: "",
  invitedByName: "Founder",
  status: "pending",
  expiresAt: "2030-01-01T00:00:00Z",
  companyId: "company-" + id,
  companyName: "Fictional Works " + id,
});
const reloadSession = vi.fn(async (_companyId?: string): Promise<void> => {});
type Hook = ReturnType<typeof useMyInvitations>;
let hook: Hook;
const capture = (value: Hook) => { hook = value; };
function Probe({ onHook }: { onHook: (value: Hook) => void }) {
  const value = useMyInvitations({ reloadSession });
  useEffect(() => onHook(value));
  return null;
}
let root: ReturnType<typeof createRoot> | null = null;
async function open() {
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(<Probe onHook={capture} />));
}
const answers = () => env.request.mock.calls.filter(([, method]) => method === "POST");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.request.mockReset();
  reloadSession.mockReset().mockResolvedValue(undefined);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

it("goes from loading to failed, and to empty after a retry", async () => {
  let fail!: (error: Error) => void;
  env.request
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }))
    .mockResolvedValueOnce({ invitations: [] });
  await open();
  expect(hook.state).toBe("loading");
  await act(async () => fail(new Error("offline")));
  expect(hook.state).toBe("failed");
  await act(async () => hook.reload());
  expect(hook.state).toBe("empty");
});

it("declines one invitation and keeps the other", async () => {
  let waiting = [invitation("one"), invitation("two")];
  env.request.mockImplementation(async (path: string) => {
    if (path === "/invitations/one/decline") waiting = [invitation("two")];
    return { invitations: waiting };
  });
  await open();
  expect(hook.state).toBe("list");
  await act(async () => { await hook.decline(hook.invitations[0]); });
  expect(hook.invitations.map((i) => i.id)).toEqual(["two"]);
  expect(reloadSession).not.toHaveBeenCalled();
});

it("sends one answer for many taps and opens the joined company", async () => {
  let accept!: () => void;
  env.request.mockImplementation((path: string) =>
    path.endsWith("/accept")
      ? new Promise<void>((resolve) => { accept = resolve; })
      : Promise.resolve({ invitations: [invitation("one"), invitation("two")] }));
  await open();
  await act(async () => {
    void hook.accept(hook.invitations[0]);
    void hook.accept(hook.invitations[0]);
    void hook.decline(hook.invitations[1]);
  });
  expect(answers()).toEqual([["/invitations/one/accept", "POST", {}]]);
  expect(hook.answering).toEqual({ id: "one", answer: "accept" });
  expect(hook.locked).toBe(true);
  await act(async () => accept());
  expect(reloadSession).toHaveBeenCalledWith("company-one");
  expect(hook.answering).toBeNull();
  expect(hook.locked).toBe(false);
});

it("keeps the text of a failed answer after the list is read again", async () => {
  env.request.mockImplementation(async (_path: string, method?: string) => {
    if (method === "POST") throw Object.assign(new Error("No answer."), { code: "network" });
    return { invitations: [invitation("one")] };
  });
  await open();
  await act(async () => { await hook.accept(hook.invitations[0]); });
  expect(hook.error).toBe("No answer.");
  expect(hook.unreachable).toBe(true);
  expect(hook.state).toBe("list");
  expect(reloadSession).not.toHaveBeenCalled();
});
