// @vitest-environment happy-dom
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { joinTexts, useJoinInvitation } from "./useJoinInvitation";

const env = vi.hoisted(() => ({
  connected: true,
  publicRequest: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({})),
}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-router", () => ({ useLocalSearchParams: () => ({}) }));
vi.mock("expo-network", () => ({
  getNetworkStateAsync: async () => ({ isConnected: env.connected }),
}));
vi.mock("react-native", () => ({ Platform: { OS: "android" }, BackHandler: {} }));
vi.mock("../../client", async (original) => ({
  ...(await original<typeof import("../../client")>()),
  client: { publicRequest: env.publicRequest },
}));

const server = "https://work.example.test";
const token = "ab".repeat(32);
const goodLink = `${server}/#/invitation?token=${token}`;
const invitation = {
  email: "new@example.test",
  companyName: "Fictional Works",
  role: "member",
  title: "Engineer",
  invitedByName: "Founder",
  expiresAt: "2030-01-01T00:00:00Z",
};
const onSignIn = vi.fn();
const signIn = vi.fn(async (_email: string, _password: string): Promise<void> => {});
type Hook = ReturnType<typeof useJoinInvitation>;
type Options = Partial<Parameters<typeof useJoinInvitation>[0]>;
let hook: Hook;
const capture = (value: Hook) => { hook = value; };
function Probe({ options, onHook }: { options: Options; onHook: (value: Hook) => void }) {
  const value = useJoinInvitation({ server, onSignIn, signIn, newPage: true, ...options });
  useEffect(() => onHook(value));
  return null;
}
let root: ReturnType<typeof createRoot> | null = null;
async function open(options: Options = {}) {
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(<Probe options={options} onHook={capture} />));
}
const submit = () => act(async () => { await hook.submit(); });
const type = (name: string, password: string) =>
  act(async () => { hook.setName(name); hook.setPassword(password); });
/** The server answers the check of the link, then the given answers to joining. */
function answer(preview: object, ...joins: (Error | object)[]) {
  env.publicRequest.mockImplementation(async (_server, path) => {
    if (path === "/invitations/preview") return preview;
    const next = joins.shift();
    if (next instanceof Error) throw next;
    return next;
  });
}
const sent = (path: string) => env.publicRequest.mock.calls.filter((call) => call[1] === path);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.connected = true;
  env.publicRequest.mockReset();
  onSignIn.mockReset();
  signIn.mockReset().mockResolvedValue(undefined);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

it("checks a pasted link as soon as it is complete and shows the company", async () => {
  answer({ invitation, accountExists: false });
  await open();
  await act(async () => hook.setLink(goodLink.slice(0, -5)));
  expect(env.publicRequest).not.toHaveBeenCalled();
  await submit();
  expect(hook.errors.link).toBe(joinTexts.wholeLink);
  await act(async () => hook.setLink(goodLink));
  expect(env.publicRequest).toHaveBeenCalledWith(server, "/invitations/preview", "POST", { token });
  expect(hook.card).toEqual({
    companyName: "Fictional Works",
    invitedBy: "Founder",
    email: "new@example.test",
    role: "Member",
    title: "Engineer",
    expiresAt: "2030-01-01T00:00:00Z",
  });
  expect(hook.link).toBe("");
  expect(hook.errors).toEqual({});
});

it("creates one account, signs in with it and forgets the password", async () => {
  answer({ invitation, accountExists: false }, { email: "new@example.test" });
  await open({ initialLink: goodLink });
  await submit();
  expect(hook.errors).toEqual({ name: joinTexts.noName, password: "Use at least 8 characters." });
  await type(" New Person ", "new-password");
  await act(async () => { void hook.submit(); void hook.submit(); });
  expect(sent("/invitations/join")).toEqual([
    [server, "/invitations/join", "POST", { token, name: "New Person", password: "new-password" }],
  ]);
  expect(signIn).toHaveBeenCalledTimes(1);
  expect(signIn).toHaveBeenCalledWith("new@example.test", "new-password");
  expect(hook.password).toBe("");
  expect(onSignIn).not.toHaveBeenCalled();
});

it("opens the sign-in page with a ready account when signing in fails", async () => {
  answer({ invitation, accountExists: false }, { email: "new@example.test" });
  signIn.mockRejectedValueOnce(new Error("No answer."));
  await open({ initialLink: goodLink });
  await type("New Person", "new-password");
  await submit();
  expect(onSignIn).toHaveBeenCalledWith("new@example.test", true);
  expect(sent("/invitations/join")).toHaveLength(1);
});

it("uses the name set by the company", async () => {
  answer(
    { invitation: { ...invitation, employeeName: "Fixed Person" }, accountExists: false },
    { email: "new@example.test" },
  );
  await open({ initialLink: goodLink });
  expect(hook.fixedName).toBe("Fixed Person");
  await type("", "new-password");
  await submit();
  expect(sent("/invitations/join")[0]?.[3]).toEqual({
    token, name: "Fixed Person", password: "new-password",
  });
});

it("sends a known person to the sign-in page with the email", async () => {
  answer({ invitation, accountExists: true });
  await open({ initialLink: goodLink });
  expect(hook.accountExists).toBe(true);
  await submit();
  expect(onSignIn).toHaveBeenCalledWith("new@example.test");
  expect(sent("/invitations/join")).toHaveLength(0);
});

it("asks to sign in when the account was made in the meantime", async () => {
  answer(
    { invitation, accountExists: false },
    new NativeApiError(409, "account_exists", "An account already uses this email."),
  );
  await open({ initialLink: goodLink });
  await type("New Person", "new-password");
  await submit();
  expect(hook.accountExists).toBe(true);
  expect(hook.password).toBe("");
  expect(hook.formError).toBe("");
});

it("shows the text of the server and asks for another link when it stopped working", async () => {
  answer(
    { invitation, accountExists: false },
    new NativeApiError(409, "invitation_authority_changed", "Ask them to invite you again."),
    new NativeApiError(400, "invitation_invalid", "Ask for a new invitation."),
  );
  await open({ initialLink: goodLink });
  await type("New Person", "new-password");
  await submit();
  expect(hook.formError).toBe("Ask them to invite you again.");
  expect(hook.card).not.toBeNull();
  await submit();
  expect(hook.formError).toBe("Ask for a new invitation.");
  expect(hook.card).toBeNull();
  expect(hook.password).toBe("");
});

it("tells missing internet apart and keeps the link", async () => {
  env.connected = false;
  env.publicRequest.mockRejectedValue(new NativeApiError(0, "network", "Cannot reach."));
  await open({ initialLink: goodLink });
  expect(hook.noInternet).toBe(true);
  expect(hook.formError).toBe("");
  expect(hook.link).toBe(goodLink);
});

it("leaves the old page as it was: button to check, two passwords, back to sign in", async () => {
  answer({ invitation, accountExists: false }, { email: "new@example.test" });
  await open({ initialLink: goodLink, newPage: false, signIn: undefined });
  expect(env.publicRequest).not.toHaveBeenCalled();
  await submit();
  await type("New Person", "new-password");
  await submit();
  expect(hook.errors.repeat).toBeTruthy();
  expect(sent("/invitations/join")).toHaveLength(0);
  await act(async () => hook.setRepeat("new-password"));
  await submit();
  expect(onSignIn).toHaveBeenCalledWith("new@example.test", true);
});
