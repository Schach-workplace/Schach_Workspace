// @vitest-environment happy-dom
import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { resetTexts, useNewPassword, useResetLink } from "./usePasswordReset";
import { serverSilentText } from "./useSignIn";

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
const goodLink = `${server}/#/reset-password?token=${"ab".repeat(32)}`;
type Ask = ReturnType<typeof useResetLink>;
type Choose = ReturnType<typeof useNewPassword>;
let ask: Ask;
let choose: Choose;
const captureAsk = (value: Ask) => { ask = value; };
const captureChoose = (value: Choose) => { choose = value; };
function AskProbe({ onHook }: { onHook: (value: Ask) => void }) {
  const value = useResetLink({ server, newPage: true });
  useEffect(() => onHook(value));
  return null;
}
function ChooseProbe({ link, onHook }: { link?: string; onHook: (value: Choose) => void }) {
  const value = useNewPassword({ server, initialLink: link, newPage: true });
  useEffect(() => onHook(value));
  return null;
}
let root: ReturnType<typeof createRoot> | null = null;
async function show(node: ReactNode) {
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(node));
}
const send = () => act(async () => { await ask.submit(); });
const save = () => act(async () => { await choose.submit(); });
async function type(password: string, repeat: string, link?: string) {
  await act(async () => {
    choose.setPassword(password);
    choose.setRepeat(repeat);
    if (link !== undefined) choose.setLink(link);
  });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.connected = true;
  env.publicRequest.mockReset().mockResolvedValue({});
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

it("asks for an email and shows the answer of the server under the field", async () => {
  await show(<AskProbe onHook={captureAsk} />);
  await act(async () => ask.setEmail("   "));
  await send();
  expect(ask.emailError).toBe(resetTexts.noEmail);
  expect(env.publicRequest).not.toHaveBeenCalled();
  env.publicRequest.mockRejectedValueOnce(
    new NativeApiError(422, "validation", "Enter a valid email address."),
  );
  await act(async () => ask.setEmail("person"));
  await send();
  expect(ask.emailError).toBe("Enter a valid email address.");
  expect(ask.formError).toBe("");
  expect(ask.sent).toBe(false);
});

it("sends one request and always says the same", async () => {
  env.publicRequest.mockResolvedValue({ message: "Words of the server" });
  await show(<AskProbe onHook={captureAsk} />);
  await act(async () => ask.setEmail(" person@example.test "));
  await act(async () => { void ask.submit(); void ask.submit(); });
  expect(env.publicRequest).toHaveBeenCalledTimes(1);
  expect(env.publicRequest).toHaveBeenCalledWith(
    server, "/auth/password-reset/request", "POST", { email: "person@example.test" },
  );
  expect(ask.sent).toBe(true);
  expect(ask.sentText).toBe("If this email has an account, a link is on its way.");
});

it("tells missing internet, a silent server and too many attempts apart", async () => {
  const unreachable = new NativeApiError(0, "network", "Cannot reach the company server.");
  env.publicRequest
    .mockRejectedValueOnce(unreachable)
    .mockRejectedValueOnce(unreachable)
    .mockRejectedValueOnce(new NativeApiError(429, "too_many_attempts", "Too many attempts."));
  await show(<AskProbe onHook={captureAsk} />);
  await act(async () => ask.setEmail("person@example.test"));
  env.connected = false;
  await send();
  expect([ask.noInternet, ask.formError]).toEqual([true, ""]);
  env.connected = true;
  await send();
  expect([ask.noInternet, ask.formError]).toEqual([false, serverSilentText]);
  await send();
  expect(ask.formError).toBe("Too many attempts.");
});

it("puts each error under its field and sends nothing", async () => {
  await show(<ChooseProbe onHook={captureChoose} />);
  expect(choose.showLinkField).toBe(true);
  await type("tiny", "tiny", goodLink.replace("work.", "other."));
  await save();
  expect(choose.errors).toEqual({
    link: resetTexts.wholeLink,
    password: "Use at least 8 characters.",
  });
  await type("new-password", "other", goodLink);
  await save();
  expect(choose.errors).toEqual({ repeat: "The two passwords are not the same." });
  expect(env.publicRequest).not.toHaveBeenCalled();
});

it("saves once, then forgets the link and the passwords", async () => {
  await show(<ChooseProbe link={goodLink} onHook={captureChoose} />);
  expect(choose.showLinkField).toBe(false);
  await type("new-password", "new-password");
  await act(async () => { void choose.submit(); void choose.submit(); });
  expect(env.publicRequest).toHaveBeenCalledTimes(1);
  expect(env.publicRequest).toHaveBeenCalledWith(
    server, "/auth/password-reset/confirm", "POST",
    { token: "ab".repeat(32), password: "new-password" },
  );
  expect(choose.done).toBe(true);
  expect([choose.link, choose.password, choose.repeat]).toEqual(["", "", ""]);
  await save();
  expect(env.publicRequest).toHaveBeenCalledTimes(1);
});

it("asks for a new link when the old one stopped working", async () => {
  env.publicRequest.mockRejectedValueOnce(
    new NativeApiError(400, "reset_link_invalid", "Words of the server"),
  );
  await show(<ChooseProbe link={goodLink} onHook={captureChoose} />);
  await type("new-password", "new-password");
  await save();
  expect(choose.errors).toEqual({ link: "This link does not work any more. Ask for a new one." });
  expect(choose.showLinkField).toBe(true);
  expect(choose.link).toBe("");
  expect(choose.formError).toBe("");
});
