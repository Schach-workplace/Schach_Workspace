// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Login from "./app/login";
import { NativeApiError } from "./client";
import { routeAccessLink } from "./accessLink";
const env = vi.hoisted(() => ({
  signIn: vi.fn(async (..._args: string[]): Promise<void> => {}),
  session: null as object | null,
  signInReason: null as string | null,
  feedback: vi.fn(() => true),
  connected: true,
  endpoint: "",
  accessLink: "",
  error: "",
  setError: vi.fn(),
  back: null as (() => boolean) | null,
  publicRequest: vi.fn(async (..._args: unknown[]): Promise<any> => ({
    available: false,
  })),
}));
vi.mock("./features/shell/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    session: env.session,
    restoring: false,
    signInReason: env.signInReason,
    error: env.error,
    signIn: env.signIn,
    setError: env.setError,
  }),
  styles: {},
}));
vi.mock("./feedback", () => ({ useFeedback: () => env.feedback }));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-network", () => ({
  getNetworkStateAsync: async () => ({ isConnected: env.connected }),
}));
vi.mock("react-native-svg", () => ({ default: () => null, Path: () => null, Rect: () => null }));
vi.mock("./ui/icons", () => ({
  icons: new Proxy({}, { get: () => () => null }),
}));
vi.mock("./client", async (original) => ({
  ...(await original<typeof import("./client")>()),
  client: {
    get endpoint() {
      return env.endpoint;
    },
    publicRequest: env.publicRequest,
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 26, left: 0 }),
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ accessLink: env.accessLink }),
  Redirect: ({ href }: any) => createElement("span", {}, "Redirect " + href),
}));
// The new pages need the real parts of the web build. It has no Android Back and no screen reader.
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    BackHandler: {
      addEventListener: (_event: string, listener: () => boolean) => {
        env.back = listener;
        return { remove: () => { env.back = null; } };
      },
    },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      isScreenReaderEnabled: async () => false,
      getRecommendedTimeoutMillis: async (time: number) => time,
      announceForAccessibility: () => {},
    },
    Keyboard: {
      isVisible: () => false,
      metrics: () => undefined,
      addListener: () => ({ remove() {} }),
      dismiss: () => {},
    },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
  };
});
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.signIn.mockReset().mockResolvedValue(undefined);
  env.setError.mockReset();
  env.back = null;
  env.error = "";
  env.session = null;
  env.signInReason = null;
  env.connected = true;
  env.feedback.mockClear();
  env.endpoint = "";
  env.accessLink = "";
  env.publicRequest.mockReset().mockResolvedValue({ available: false });
  vi.stubGlobal("__DEV__", false);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
async function render() {
  const c = document.createElement("div");
  document.body.appendChild(c);
  const root = createRoot(c);
  await act(async () => root.render(createElement(Login)));
  const press = async (label: string) => {
    const target = [...c.querySelectorAll('button, [role="button"]')].find(
      (e) => e.textContent === label || e.getAttribute("aria-label") === label,
    ) as HTMLElement;
    await act(async () => {
      target.click();
      await vi.dynamicImportSettled();
    });
  };
  return {
    c,
    press,
    unmount: async () => {
      await act(async () => root.unmount());
      c.remove();
    },
  };
}
async function fill(c: HTMLElement, label: string, value: string) {
  const input = c.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const enter = (c: HTMLElement, label: string) =>
  act(async () => {
    c.querySelector(`[aria-label="${label}"]`)!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    await vi.dynamicImportSettled();
  });
async function fillSignIn(c: HTMLElement) {
  await fill(c, "Email or employee ID", "fictional@example.invalid");
  await fill(c, "Password", "Fictional secret");
}
const serverField = (c: HTMLElement) =>
  c.querySelector('[aria-label="Company server"]') as HTMLInputElement | null;

function receiveLink(route: string) {
  const server = "https://fixture.invalid";
  const hash = `#/${route}?token=${"ab".repeat(32)}`;
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", server);
  vi.stubEnv("EXPO_PUBLIC_ACCESS_LINKS", "1");
  vi.useFakeTimers();
  env.accessLink = routeAccessLink(server + "/access-link" + hash).split("=")[1];
  return { server };
}

it("prepares an HTTPS reset-password handoff on the selected server without submitting it", async () => {
  const { server } = receiveLink("reset-password");
  const { c, press, unmount } = await render();
  try {
    expect(c.textContent).toContain("Choose a new password");
    // The page has the link and does not show it: it is as good as a password
    expect(c.querySelector('[data-testid="new-password-link"]')).toBeNull();
    expect(c.innerHTML).not.toContain("ab".repeat(32));
    expect(env.publicRequest).not.toHaveBeenCalled();
    await fill(c, "New password, required", "new-qa-password");
    await fill(c, "Repeat new password, required", "new-qa-password");
    await press("Save password");
    expect(env.publicRequest).toHaveBeenLastCalledWith(server, "/auth/password-reset/confirm", "POST", {
      token: "ab".repeat(32),
      password: "new-qa-password",
    });
  } finally {
    vi.useRealTimers();
    await unmount();
  }
});

it("checks an HTTPS invitation handoff on the selected server without showing it or joining", async () => {
  const { server } = receiveLink("invitation");
  env.publicRequest.mockResolvedValue({
    invitation: { email: "new@example.test", companyName: "Fictional Works", role: "member" },
    accountExists: false,
  });
  const { c, unmount } = await render();
  try {
    expect(env.publicRequest.mock.calls).toEqual([
      [server, "/invitations/preview", "POST", { token: "ab".repeat(32) }],
    ]);
    expect(c.textContent).toContain("Fictional Works");
    expect(c.innerHTML).not.toContain("ab".repeat(32));
  } finally {
    vi.useRealTimers();
    await unmount();
  }
});

it("tells a signed-in person to sign out before using a link, and opens Home", async () => {
  receiveLink("invitation");
  env.session = {};
  const { c, unmount } = await render();
  expect(c.textContent).toContain("Redirect /(tabs)/home");
  expect(env.feedback).toHaveBeenCalledWith("Sign out first to use this link.", "warning");
  vi.useRealTimers();
  await unmount();
});

it("says once why the page opened, without the words of the failed request", async () => {
  env.signInReason = "session_ended";
  env.error = "Please sign in to continue.";
  const { c, unmount } = await render();
  expect(c.textContent).toContain("Your sign-in has ended. Please sign in again.");
  expect(c.textContent).not.toContain("Please sign in to continue.");
  await unmount();
});

it("signs a release build in to the configured server without a server field", async () => {
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", "https://work.schachengineers.com");
  env.endpoint = "https://retained.example.in";
  const { c, press, unmount } = await render();
  // The name of the app, and no company before somebody signs in
  expect(c.querySelector('[data-testid="app-name"]')?.textContent).toBe("Workspace");
  expect(c.innerHTML).not.toMatch(/Schach Engineers|KaroTrip/);
  expect(c.textContent).not.toContain("work.schachengineers.com");
  expect(c.textContent).not.toContain("Company server");
  expect(serverField(c)).toBeNull();
  expect(c.textContent).not.toContain("Use a different server");
  await fillSignIn(c);
  await press("Sign in");
  expect(env.signIn).toHaveBeenCalledWith(
    "https://work.schachengineers.com",
    "fictional@example.invalid",
    "Fictional secret",
    "",
    "",
  );
  await unmount();
});

it("uses the pinned Expo Go API without displaying or offering to edit the server", async () => {
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", "http://192.168.1.10:8080");
  vi.stubEnv("EXPO_PUBLIC_EXPO_GO_SERVER_PIN", "1");
  vi.stubGlobal("__DEV__", true);
  env.endpoint = "https://retained.example.in";
  const { c, press, unmount } = await render();
  try {
    expect(c.textContent).not.toContain("192.168.1.10");
    expect(c.textContent).not.toContain("Company server");
    expect(c.textContent).not.toContain("Use a different server");
    expect(serverField(c)).toBeNull();
    await fillSignIn(c);
    await press("Sign in");
    expect(env.signIn).toHaveBeenCalledWith(
      "http://192.168.1.10:8080",
      "fictional@example.invalid",
      "Fictional secret",
      "",
      "",
    );
  } finally {
    await unmount();
  }
});

it("lets only a development build switch away from the configured server", async () => {
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", "https://work.schachengineers.com");
  vi.stubGlobal("__DEV__", true);
  env.endpoint = "http://localhost:8080";
  const { c, press, unmount } = await render();
  expect(serverField(c)).toBeNull();
  await press("Use a different server");
  expect(serverField(c)?.value).toBe("http://localhost:8080");
  await fillSignIn(c);
  await press("Sign in");
  expect(env.signIn).toHaveBeenCalledWith(
    "http://localhost:8080",
    "fictional@example.invalid",
    "Fictional secret",
    "",
    "",
  );
  await unmount();
});

it("keeps the server field when no server is configured", async () => {
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", "");
  const { c, unmount } = await render();
  expect(serverField(c)).not.toBeNull();
  expect(c.textContent).not.toContain("Use a different server");
  await unmount();
});

it("gives the sign-in form a named heading and supports the password keyboard action", async () => {
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", "https://workspace.example.in");
  const { c, unmount } = await render();
  try {
    const heading = c.querySelector('[role="heading"]');
    expect(heading?.textContent).toBe("Sign in");
    expect(heading?.getAttribute("aria-label")).toBe(
      "Sign in to Workspace",
    );
    await fill(c, "Email or employee ID", "OPS/12-A");
    await fill(c, "Password", "example-password");
    await enter(c, "Password");
    expect(env.signIn).toHaveBeenCalledWith(
      "https://workspace.example.in",
      "OPS/12-A",
      "example-password",
      "",
      "",
    );
  } finally {
    await unmount();
  }
});

it("has visible credential labels and password-manager hints with an explicit visibility toggle", async () => {
  const { c, press, unmount } = await render();
  for (const label of ["Email or employee ID", "Password"]) {
    expect(
      [...c.querySelectorAll("div, span")].some((e) => e.textContent === label),
    ).toBe(true);
  }
  const password = c.querySelector(
    '[aria-label="Password"]',
  ) as HTMLInputElement;
  expect(password.type).toBe("password");
  expect(password.autocomplete).toBe("current-password");
  expect(
    c.querySelector('[aria-label="Email or employee ID"]')?.getAttribute("autocomplete"),
  ).toBe("username");
  await fill(c, "Password", "Example1");
  await press("Show password");
  expect(password.type).toBe("text");
  await press("Hide password");
  expect(password.type).toBe("password");
  await unmount();
});
it("challenges for only one factor after valid credentials and guards duplicate verification", async () => {
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", "https://work.schachengineers.com");
  let resolve!: () => void;
  env.signIn
    .mockRejectedValueOnce(new NativeApiError(401, "invalid_credentials", "Invalid credentials"))
    .mockRejectedValueOnce(new NativeApiError(401, "mfa_required", "Verify your sign-in"))
    .mockRejectedValueOnce(new NativeApiError(401, "invalid_mfa", "Invalid code"))
    .mockImplementationOnce(
    () =>
      new Promise<void>((r) => {
        resolve = r;
      }),
  );
  const { c, press, unmount } = await render();
  await fill(c, "Email or employee ID", "fictional@example.invalid");
  await fill(c, "Password", "Wrong password");
  await press("Sign in");
  expect(c.querySelector('[aria-label="Code"]')).toBeNull();
  await fill(c, "Password", "Fictional secret");
  await enter(c, "Password");
  expect(env.signIn.mock.calls[1]).toEqual([
    "https://work.schachengineers.com", "fictional@example.invalid", "Fictional secret", "", "",
  ]);
  expect(c.querySelector('[aria-label="Password"]')).toBeNull();
  expect(c.querySelector('[aria-label="Recovery code"]')).toBeNull();
  expect(c.querySelector('[aria-label="Code"]')?.getAttribute("autocomplete"))
    .toBe("one-time-code");
  await fill(c, "Code", "123 456");
  await press("Sign in");
  expect(env.signIn.mock.calls[2]?.slice(-2)).toEqual(["123456", ""]);
  expect((c.querySelector('[aria-label="Code"]') as HTMLInputElement).value).toBe("");
  await press("Use a recovery code");
  expect(c.querySelector('[aria-label="Code"]')).toBeNull();
  await fill(c, "Recovery code", " ABCDEF0123 ");
  await act(async () => {
    // Go on the keyboard has no guard of its own, as the button has: only the hook can stop the second one
    for (let time = 0; time < 2; time++)
      c.querySelector('[aria-label="Recovery code"]')!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
  });
  expect(env.signIn).toHaveBeenCalledTimes(4);
  expect(env.signIn).toHaveBeenLastCalledWith(
    "https://work.schachengineers.com",
    "fictional@example.invalid",
    "Fictional secret",
    "",
    "abcdef0123",
  );
  expect(c.querySelector('[aria-label="Signing in…"]')?.getAttribute("aria-busy")).toBe("true");
  await press("Signing in…");
  expect(env.signIn).toHaveBeenCalledTimes(4);
  await act(async () => resolve());
  expect((c.querySelector('[aria-label="Recovery code"]') as HTMLInputElement).value).toBe("");
  await unmount();
});
it("allows retry after an error without discarding the entered credentials", async () => {
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", "https://work.example.test");
  env.signIn.mockRejectedValueOnce(Error("Fictional network failure"));
  const { c, press, unmount } = await render();
  await fillSignIn(c);
  await press("Sign in");
  expect(c.querySelector('[role="alert"]')?.textContent).toBe("Fictional network failure");
  expect(
    (c.querySelector('[aria-label="Password"]') as HTMLInputElement).value,
  ).toBe("Fictional secret");
  await enter(c, "Password");
  expect(env.signIn).toHaveBeenCalledTimes(2);
  await unmount();
});

it("clears the password and factor when leaving verification", async () => {
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", "https://work.example.test");
  env.signIn.mockRejectedValueOnce(new NativeApiError(401, "mfa_required", "Verify"));
  const { c, press, unmount } = await render();
  expect(c.querySelector('[aria-label="Code"]')).toBeNull();
  expect(c.querySelector('[aria-label="Recovery code"]')).toBeNull();
  await fillSignIn(c);
  await press("Sign in");
  expect(c.querySelector('[aria-label="Code"]')).not.toBeNull();
  await fill(c, "Code", "123456");
  await press("Back to Sign in");
  expect((c.querySelector('[aria-label="Password"]') as HTMLInputElement).value).toBe("");
  expect(c.querySelector('[aria-label="Code"]')).toBeNull();
  await unmount();
});

it("offers an emailed reset link only when the server can send email", async () => {
  vi.useFakeTimers();
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", "https://work.example.test");
  env.publicRequest.mockImplementation(async (_server, path) =>
    path === "/auth/password-reset"
      ? { available: true }
      : {
          message: "If an account uses this email, a reset link is on its way.",
        },
  );
  const { c, press, unmount } = await render();
  expect(c.textContent).not.toContain("Forgot password?");
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(env.publicRequest).toHaveBeenCalledWith(
    "https://work.example.test",
    "/auth/password-reset",
  );
  await press("Forgot password?");
  await fill(c, "Work email, required", "person@example.test");
  await press("Send the link");
  expect(env.publicRequest).toHaveBeenLastCalledWith(
    "https://work.example.test",
    "/auth/password-reset/request",
    "POST",
    { email: "person@example.test" },
  );
  expect(c.textContent).toContain("If this email has an account, a link is on its way.");
  expect(env.signIn).not.toHaveBeenCalled();
  // Back on the sign-in page, without another tap
  expect(c.querySelector('[aria-label="Password"]')).not.toBeNull();
  await unmount();
  vi.useRealTimers();
});

it("returns from verification with Android Back and clears the sign-in secrets", async () => {
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", "https://work.example.test");
  env.signIn.mockRejectedValueOnce(new NativeApiError(401, "mfa_required", "Verify"));
  const { c, press, unmount } = await render();
  await fillSignIn(c);
  await press("Sign in");
  await fill(c, "Code", "123456");
  expect(env.back).not.toBeNull();
  await act(async () => { expect(env.back?.()).toBe(true); });
  expect(c.querySelector('[aria-label="Code"]')).toBeNull();
  expect((c.querySelector('[aria-label="Password"]') as HTMLInputElement).value).toBe("");
  expect(env.back).toBeNull();
  await unmount();
});

it("resets a password inside Workspace and only accepts a link from the current server", async () => {
  vi.useFakeTimers();
  const endpoint = "https://work.example.test";
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", endpoint);
  env.publicRequest.mockResolvedValue({ available: true });
  const { c, press, unmount } = await render();
  const token = "ab".repeat(32);
  try {
    await act(async () => vi.advanceTimersByTimeAsync(500));
    await press("Forgot password?");
    await press("I have a link");
    expect(c.querySelector('[aria-label="Back to Sign in"]')).not.toBeNull();
    // A field with an error also speaks the error, so the fields are found by their test ID
    const type = async (name: string, value: string) => {
      const label = c.querySelector(`[data-testid="new-password-${name}"]`)!.getAttribute("aria-label")!;
      await fill(c, label, value);
    };
    const save = async () => {
      vi.advanceTimersByTime(1000); // not a double tap
      await press("Save password");
    };
    await type("link", "https://other.example.test/#/reset-password?token=" + token);
    await type("new", "tiny");
    await type("repeat", "tiny");
    await save();
    expect(c.querySelector('[data-testid="new-password-link"]')?.getAttribute("aria-label"))
      .toContain("Paste the whole link from the email.");
    await type("link", endpoint + "/#/reset-password?token=" + token);
    await save();
    expect(c.querySelector('[data-testid="new-password-new"]')?.getAttribute("aria-label"))
      .toContain("Use at least 8 characters.");
    await type("new", "new-qa-password");
    await save();
    expect(c.textContent).toContain("The two passwords are not the same.");
    expect(env.publicRequest).toHaveBeenCalledTimes(1);
    await type("repeat", "new-qa-password");
    await save();
    expect(env.publicRequest).toHaveBeenLastCalledWith(
      endpoint,
      "/auth/password-reset/confirm",
      "POST",
      {
        token,
        password: "new-qa-password",
      },
    );
    expect(c.textContent).toContain("Password changed");
    expect(c.querySelector("input")).toBeNull();
    await press("Sign in");
    expect(c.querySelector('[data-testid="sign-in-email"]')).not.toBeNull();
  } finally {
    vi.useRealTimers();
    await unmount();
  }
});

it("hides the reset option when the server has no email configured", async () => {
  vi.useFakeTimers();
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", "https://work.example.test");
  const { c, unmount } = await render();
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(env.publicRequest).toHaveBeenCalled();
  expect(c.textContent).not.toContain("Forgot password?");
  vi.useRealTimers();
  await unmount();
});
