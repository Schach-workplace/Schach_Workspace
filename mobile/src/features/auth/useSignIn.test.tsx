// @vitest-environment happy-dom
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { routeAccessLink } from "../../accessLink";
import { NativeApiError } from "../../client";
import {
  accessLinkTexts,
  serverSilentText,
  signInReasonTexts,
  useSignIn,
  type SignInOptions,
  type SignInWorkspace,
} from "./useSignIn";

const env = vi.hoisted(() => ({
  accessLink: "",
  connected: true,
  endpoint: "",
  back: null as (() => boolean) | null,
  publicRequest: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ available: false })),
}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-network", () => ({
  getNetworkStateAsync: async () => ({ isConnected: env.connected }),
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ accessLink: env.accessLink }),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      env.back = listener;
      return { remove: () => { env.back = null; } };
    },
  },
}));
vi.mock("../../client", async (original) => ({
  ...(await original<typeof import("../../client")>()),
  client: {
    get endpoint() { return env.endpoint; },
    publicRequest: env.publicRequest,
  },
}));

const server = "https://work.example.test";
const signIn = vi.fn(async (..._args: string[]): Promise<void> => {});
const setError = vi.fn();
let root: ReturnType<typeof createRoot> | null = null;
type Hook = ReturnType<typeof useSignIn>;
let hook: Hook;
const capture = (value: Hook) => { hook = value; };

function Probe({ workspace, options, onHook }: {
  workspace: SignInWorkspace;
  options: SignInOptions;
  onHook: (value: Hook) => void;
}) {
  const value = useSignIn(workspace, options);
  useEffect(() => onHook(value));
  return null;
}
async function open(options: SignInOptions = { newPage: true }, workspace: Partial<SignInWorkspace> = {}) {
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(
    <Probe options={options} onHook={capture}
      workspace={{ session: null, restoring: false, error: "", setError, signIn, ...workspace }} />,
  ));
}
async function type(email: string, password: string) {
  await act(async () => { hook.setEmail(email); hook.setPassword(password); });
}
const submit = () => act(async () => { await hook.submit(); });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("__DEV__", false);
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", server);
  Object.assign(env, { accessLink: "", connected: true, endpoint: "", back: null });
  env.publicRequest.mockReset().mockResolvedValue({ available: false });
  signIn.mockReset().mockResolvedValue(undefined);
  setError.mockReset();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("gives each empty field its own error and sends nothing", async () => {
  await open();
  await submit();
  expect(hook.fieldErrors).toEqual({
    email: "Enter your email or employee ID.",
    password: "Enter your password.",
  });
  await type("OPS/12", "");
  await submit();
  expect(hook.fieldErrors).toEqual({ password: "Enter your password." });
  expect(signIn).not.toHaveBeenCalled();
});

it("sends one request for many taps and forgets the password after success", async () => {
  let finish!: () => void;
  signIn.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  await open();
  await type("person@example.test", "Fictional secret");
  await act(async () => { void hook.submit(); void hook.submit(); });
  expect(hook.busy).toBe(true);
  await submit();
  expect(signIn).toHaveBeenCalledTimes(1);
  expect(signIn).toHaveBeenCalledWith(server, "person@example.test", "Fictional secret", "", "");
  await act(async () => finish());
  expect(hook.busy).toBe(false);
  expect(hook.password).toBe("");
});

it.each([
  [401, "invalid_credentials", "Email, employee ID or password is incorrect."],
  [429, "too_many_attempts", "Too many attempts. Try again in 15 minutes."],
  [403, "inactive_account", "This account has no active company membership."],
])("keeps the email and shows the text of the server for %s %s", async (status, code, message) => {
  signIn.mockRejectedValueOnce(new NativeApiError(status, code, message));
  await open();
  await type("person@example.test", "Fictional secret");
  await submit();
  expect(hook.formError).toBe(message);
  expect(hook.noInternet).toBe(false);
  expect(hook.email).toBe("person@example.test");
});

it("tells missing internet apart from a silent server and sends the same data again", async () => {
  const unreachable = new NativeApiError(0, "network", "Could not reach Workspace.");
  signIn.mockRejectedValueOnce(unreachable).mockRejectedValueOnce(unreachable);
  env.connected = false;
  await open();
  await type("person@example.test", "Fictional secret");
  await submit();
  expect(hook.noInternet).toBe(true);
  expect(hook.formError).toBe("");
  await act(async () => hook.closeNoInternet());
  expect(hook.noInternet).toBe(false);
  expect(hook.password).toBe("Fictional secret");
  env.connected = true;
  await submit();
  expect(hook.noInternet).toBe(false);
  expect(hook.formError).toBe(serverSilentText);
  await submit();
  expect(signIn).toHaveBeenCalledTimes(3);
  expect(signIn.mock.calls[2]).toEqual(signIn.mock.calls[0]);
});

it("asks for the code after a correct password and clears a wrong code", async () => {
  signIn
    .mockRejectedValueOnce(new NativeApiError(401, "mfa_required", "Enter a code."))
    .mockRejectedValueOnce(new NativeApiError(401, "invalid_mfa", "The code is wrong."));
  await open();
  await type("person@example.test", "Fictional secret");
  await submit();
  expect(hook.page).toBe("code");
  expect(hook.formError).toBe("");
  await act(async () => hook.setCode("12 34"));
  expect(hook.codeReady).toBe(false);
  await submit();
  expect(hook.fieldErrors.code).toBe("Type the 6 digits.");
  expect(signIn).toHaveBeenCalledTimes(1);
  await act(async () => hook.setCode("123 4567"));
  expect(hook.code).toBe("123456");
  await submit();
  expect(signIn.mock.calls[1]?.slice(-2)).toEqual(["123456", ""]);
  expect(hook.formError).toBe("The code is wrong.");
  expect(hook.code).toBe("");
  await act(async () => hook.changeVerification("recovery"));
  expect(hook.formError).toBe("");
  await act(async () => hook.setCode(" ABCDEF0123 "));
  await submit();
  expect(signIn.mock.calls[2]?.slice(-3)).toEqual(["Fictional secret", "", "abcdef0123"]);
});

it("says it simply when the server cannot check codes", async () => {
  signIn
    .mockRejectedValueOnce(new NativeApiError(401, "mfa_required", "Enter a code."))
    .mockRejectedValueOnce(new NativeApiError(503, "mfa_unconfigured", "Not configured."));
  await open();
  await type("person@example.test", "Fictional secret");
  await submit();
  await act(async () => hook.setCode("123456"));
  await submit();
  expect(hook.formError).toBe("The server cannot check codes now. Ask your company admin.");
});

it("forgets the password and the code with Back and with Android Back", async () => {
  signIn.mockRejectedValue(new NativeApiError(401, "mfa_required", "Enter a code."));
  await open();
  for (const leave of [() => hook.back(), () => { expect(env.back?.()).toBe(true); }]) {
    await type("person@example.test", "Fictional secret");
    await submit();
    await act(async () => hook.setCode("123456"));
    await act(async () => leave());
    expect(hook.page).toBe("sign_in");
    expect(hook.password).toBe("");
    expect(hook.code).toBe("");
    expect(hook.email).toBe("person@example.test");
    expect(env.back).toBeNull();
  }
});

it("offers a new password only when the server can send email", async () => {
  vi.useFakeTimers();
  await open();
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(env.publicRequest).toHaveBeenCalledWith(server, "/auth/password-reset");
  expect(hook.canResetPassword).toBe(false);
  await act(async () => root?.unmount());
  env.publicRequest.mockResolvedValue({ available: true });
  await open();
  expect(hook.canResetPassword).toBe(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(hook.canResetPassword).toBe(true);
  await act(async () => hook.openForgot());
  expect(hook.page).toBe("forgot");
  await act(async () => hook.finishReset());
  expect(hook.page).toBe("sign_in");
});

function receiveLink(route: string) {
  vi.useFakeTimers();
  vi.stubEnv("EXPO_PUBLIC_ACCESS_LINKS", "1");
  const link = `${server}/access-link#/${route}?token=${"ab".repeat(32)}`;
  env.accessLink = routeAccessLink(link).split("=")[1];
  return link.replace("access-link", "");
}
it.each([
  ["invitation", "join"],
  ["reset-password", "new_password"],
] as const)("opens the right page for a link of the kind %s", async (route, page) => {
  const link = receiveLink(route);
  await open();
  expect(hook.page).toBe(page);
  expect(hook.received?.link).toBe(link);
  expect(hook.linkProblem).toBe("");
  await act(async () => hook.back());
  expect(hook.page).toBe("sign_in");
  expect(hook.received).toBeUndefined();
});

it("opens nothing for an old link and says why", async () => {
  env.accessLink = "999999";
  await open();
  expect(hook.page).toBe("sign_in");
  expect(hook.linkProblem).toBe(accessLinkTexts.old);
});

it("asks a signed-in person to sign out before using a link", async () => {
  receiveLink("invitation");
  const onLinkRefused = vi.fn();
  await open({ newPage: true, onLinkRefused }, { session: {} });
  expect(hook.page).toBe("sign_in");
  expect(hook.linkProblem).toBe(accessLinkTexts.signedIn);
  expect(onLinkRefused).toHaveBeenCalledTimes(1);
  expect(onLinkRefused).toHaveBeenCalledWith(accessLinkTexts.signedIn);
});

it("says why the page opened", async () => {
  await open();
  expect(hook.reasonText).toBe("");
  await act(async () => root?.unmount());
  await open({ newPage: true, reason: "session_ended" });
  expect(hook.reasonText).toBe(signInReasonTexts.session_ended);
  await act(async () => root?.unmount());
  await open({ newPage: true }, {
    error: "Signed out on this device. Workplace could not confirm server sign-out.",
  });
  expect(hook.reason).toBe("server_not_told");
});

it("comes back from joining with the email and a ready account", async () => {
  await open();
  await act(async () => hook.openJoin());
  expect(hook.page).toBe("join");
  await act(async () => hook.finishJoin("new@example.test", true));
  expect(hook.page).toBe("sign_in");
  expect(hook.email).toBe("new@example.test");
  expect(hook.reasonText).toBe("Your account is ready. Sign in.");
});

it("lets only a development build change the configured server", async () => {
  await open();
  expect(hook.showServerField).toBe(false);
  expect(hook.canChangeServer).toBe(false);
  await act(async () => root?.unmount());
  vi.stubGlobal("__DEV__", true);
  env.endpoint = "http://localhost:8080";
  await open();
  expect(hook.server).toBe(server);
  expect(hook.canChangeServer).toBe(true);
  await act(async () => hook.changeServer());
  expect(hook.showServerField).toBe(true);
  expect(hook.server).toBe("http://localhost:8080");
});

it("lets the old page send empty fields and shows its error through the workspace", async () => {
  signIn.mockRejectedValueOnce(new Error("Fictional network failure"));
  await open({});
  await submit();
  expect(signIn).toHaveBeenCalledWith(server, "", "", "", "");
  expect(setError).toHaveBeenLastCalledWith("Fictional network failure");
  expect(hook.formError).toBe("");
});
