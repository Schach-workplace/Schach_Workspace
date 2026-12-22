// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Login from "./app/login";
import { NativeApiError } from "./client";
import { routeAccessLink } from "./accessLink";
const env = vi.hoisted(() => ({
  signIn: vi.fn(async () => {}),
  endpoint: "",
  accessLink: "",
  error: "",
  setError: vi.fn(),
  back: null as (() => boolean) | null,
  actions: new Map<string, () => void>(),
  publicRequest: vi.fn(async (..._args: unknown[]): Promise<any> => ({
    available: false,
  })),
}));
vi.mock("./Workspace", () => ({
  useWorkspace: () => ({
    session: null,
    error: env.error,
    signIn: env.signIn,
    setError: env.setError,
  }),
  styles: {},
}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("./client", async (original) => ({
  ...(await original<typeof import("./client")>()),
  client: {
    get endpoint() {
      return env.endpoint;
    },
    publicRequest: env.publicRequest,
  },
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, disabled, busy, centered }: any) => {
    env.actions.set(title, onPress);
    return createElement(
      "button",
      { onClick: onPress, disabled: disabled || busy, "data-centered": centered },
      title,
    );
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: any) => createElement("main", {}, children),
}));
vi.mock("./KeyboardFrame", () => ({
  default: ({ children }: any) => children,
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ accessLink: env.accessLink }),
  Redirect: ({ href }: any) => createElement("span", {}, "Redirect " + href),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      env.back = listener;
      return { remove: () => { env.back = null; } };
    },
  },
  StyleSheet: { create: <T,>(s: T) => s },
  Image: () => createElement("img"),
  View: ({ children }: any) => createElement("div", {}, children),
  Pressable: ({ accessibilityLabel, onPress, disabled, children }: any) =>
    createElement("button", { "aria-label": accessibilityLabel, onClick: onPress, disabled }, children),
  ScrollView: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children, onPress, accessibilityRole, accessibilityLabel, accessibilityLiveRegion }: any) =>
    createElement(
      "span",
      {
        onClick: onPress,
        role: accessibilityRole === "header" ? "heading" : accessibilityRole,
        "aria-label": accessibilityLabel,
        "aria-live": accessibilityLiveRegion,
      },
      children,
    ),
  TextInput: ({
    accessibilityLabel,
    value,
    onChangeText,
    secureTextEntry,
    autoComplete,
    textContentType,
    editable,
    onSubmitEditing,
  }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      onInput: (e: any) => onChangeText(e.target.value),
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key === "Enter") onSubmitEditing?.();
      },
      type: secureTextEntry ? "password" : "text",
      autoComplete,
      "data-content-type": textContentType,
      disabled: editable === false,
    }),
}));
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.signIn.mockReset().mockResolvedValue(undefined);
  env.setError.mockReset();
  env.back = null;
  env.actions.clear();
  env.error = "";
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
  const root = createRoot(c);
  await act(async () => root.render(createElement(Login)));
  const press = async (label: string) => {
    const target = [...c.querySelectorAll("button")].find(
      (e) => e.textContent === label || e.getAttribute("aria-label") === label,
    ) as HTMLElement;
    await act(async () => target.click());
  };
  return { c, press, unmount: () => act(async () => root.unmount()) };
}
const serverField = (c: HTMLElement) =>
  c.querySelector('[aria-label="Company server"]') as HTMLInputElement | null;

it.each(["invitation", "reset-password"])("prepares an HTTPS %s handoff on the selected server without submitting it", async (route) => {
  const server = "https://fixture.invalid";
  const hash = `#/${route}?token=${"ab".repeat(32)}`;
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", server);
  vi.stubEnv("EXPO_PUBLIC_ACCESS_LINKS", "1");
  vi.useFakeTimers();
  env.accessLink = routeAccessLink(server + "/access-link" + hash).split("=")[1];
  const { c, unmount } = await render();
  try {
    const field = route === "invitation" ? "Workspace invitation link" : "Emailed reset link";
    const input = c.querySelector<HTMLInputElement>(`[aria-label="${field}"]`);
    expect(input?.type).toBe("password");
    expect(input?.value).toBe(server + "/" + hash);
    expect(env.publicRequest).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    await unmount();
  }
});

it("signs a release build in to the configured server without a server field", async () => {
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", "https://work.schachengineers.com");
  env.endpoint = "https://retained.example.in";
  const { c, press, unmount } = await render();
  expect(c.textContent).toContain("Workspace");
  expect(c.textContent).not.toContain("Schach Workspace");
  expect(c.textContent).not.toContain("work.schachengineers.com");
  expect(c.textContent).not.toContain("Company server");
  expect(serverField(c)).toBeNull();
  expect(c.textContent).not.toContain("Use a different server");
  await press("Sign in");
  expect(env.signIn).toHaveBeenCalledWith(
    "https://work.schachengineers.com",
    "",
    "",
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
    await press("Sign in");
    expect(env.signIn).toHaveBeenCalledWith(
      "http://192.168.1.10:8080",
      "",
      "",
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
  await press("Sign in");
  expect(env.signIn).toHaveBeenCalledWith(
    "http://localhost:8080",
    "",
    "",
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
    await act(async () => {
      c.querySelector('[aria-label="Password"]')?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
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
      [...c.querySelectorAll("span")].some((e) => e.textContent === label),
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
  await act(async () => {
    password.value = "Example1";
    password.dispatchEvent(new Event("input", { bubbles: true }));
  });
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
  expect(c.querySelector('[aria-label="Authenticator code"]')).toBeNull();
  await fill(c, "Password", "Fictional secret");
  await press("Sign in");
  expect(env.signIn.mock.calls[1]).toEqual([
    "https://work.schachengineers.com", "fictional@example.invalid", "Fictional secret", "", "",
  ]);
  expect(c.querySelector('[aria-label="Password"]')).toBeNull();
  expect(c.querySelector('[aria-label="Recovery code"]')).toBeNull();
  expect(c.querySelector('[aria-label="Authenticator code"]')?.getAttribute("autocomplete"))
    .toBe("one-time-code");
  await fill(c, "Authenticator code", "123 456");
  await press("Verify and sign in");
  expect(env.signIn.mock.calls[2]?.slice(-2)).toEqual(["123456", ""]);
  expect((c.querySelector('[aria-label="Authenticator code"]') as HTMLInputElement).value).toBe("");
  await press("Use a recovery code");
  expect(c.querySelector('[aria-label="Authenticator code"]')).toBeNull();
  await fill(c, "Recovery code", " ABCDEF0123 ");
  const submit = env.actions.get("Verify and sign in")!;
  await act(async () => {
    submit();
    submit();
  });
  expect(env.signIn).toHaveBeenCalledTimes(4);
  expect(env.signIn).toHaveBeenLastCalledWith(
    "https://work.schachengineers.com",
    "fictional@example.invalid",
    "Fictional secret",
    "",
    "abcdef0123",
  );
  expect(
    [...c.querySelectorAll("button")].find(
      (b) => b.textContent === "Signing in…",
    )?.disabled,
  ).toBe(true);
  await press("Signing in…");
  expect(env.signIn).toHaveBeenCalledTimes(4);
  await act(async () => resolve());
  expect((c.querySelector('[aria-label="Recovery code"]') as HTMLInputElement).value).toBe("");
  await unmount();
});
it("allows retry after an error without discarding the entered credentials", async () => {
  env.signIn.mockRejectedValueOnce(Error("Fictional network failure"));
  const { c, press, unmount } = await render();
  await fill(c, "Password", "Fictional secret");
  await press("Sign in");
  expect(env.setError).toHaveBeenCalledWith("Fictional network failure");
  expect(
    (c.querySelector('[aria-label="Password"]') as HTMLInputElement).value,
  ).toBe("Fictional secret");
  await press("Sign in");
  expect(env.signIn).toHaveBeenCalledTimes(2);
  await unmount();
});

it("clears the password and factor when leaving verification", async () => {
  env.signIn.mockRejectedValueOnce(new NativeApiError(401, "mfa_required", "Verify"));
  const { c, press, unmount } = await render();
  expect(c.querySelector('[aria-label="Authenticator code"]')).toBeNull();
  expect(c.querySelector('[aria-label="Recovery code"]')).toBeNull();
  await fill(c, "Password", "Fictional secret");
  await press("Sign in");
  expect(c.querySelector('[aria-label="Authenticator code"]')).not.toBeNull();
  await fill(c, "Authenticator code", "123456");
  await press("Back to sign in");
  expect((c.querySelector('[aria-label="Password"]') as HTMLInputElement).value).toBe("");
  expect(c.querySelector('[aria-label="Authenticator code"]')).toBeNull();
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
  expect(c.querySelector('button[data-centered="true"]')?.textContent).toBe(
    "Sign in",
  );
  const email = c.querySelector('[aria-label="Email"]') as HTMLInputElement;
  await act(async () => {
    email.value = "person@example.test";
    email.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Email me a reset link");
  expect(env.publicRequest).toHaveBeenLastCalledWith(
    "https://work.example.test",
    "/auth/password-reset/request",
    "POST",
    { email: "person@example.test" },
  );
  expect(c.textContent).toContain("reset link is on its way");
  expect(env.signIn).not.toHaveBeenCalled();
  await press("Sign in");
  expect(c.textContent).toContain("Sign in");
  vi.useRealTimers();
  await unmount();
});

it("returns from verification with Android Back and clears the sign-in secrets", async () => {
  env.signIn.mockRejectedValueOnce(new NativeApiError(401, "mfa_required", "Verify"));
  const { c, press, unmount } = await render();
  await fill(c, "Password", "Fictional secret");
  await press("Sign in");
  await fill(c, "Authenticator code", "123456");
  expect(env.back).not.toBeNull();
  await act(async () => { expect(env.back?.()).toBe(true); });
  expect(c.querySelector('[aria-label="Authenticator code"]')).toBeNull();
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
    await press("Use an emailed reset link");
    expect(c.querySelector('button[data-centered="true"]')?.textContent).toBe(
      "Sign in",
    );
    await fill(
      c,
      "Emailed reset link",
      "https://other.example.test/#/reset-password?token=" + token,
    );
    await fill(c, "New password", "tiny");
    await fill(c, "Repeat new password", "tiny");
    await press("Change password");
    expect(c.textContent).toContain(
      "Paste the complete reset link from this Workspace server.",
    );
    await fill(
      c,
      "Emailed reset link",
      endpoint + "/#/reset-password?token=" + token,
    );
    await press("Change password");
    expect(c.textContent).toContain("Use at least 8 characters.");
    await fill(c, "New password", "new-qa-password");
    await press("Change password");
    expect(c.textContent).toContain("The two passwords do not match.");
    expect(env.publicRequest).toHaveBeenCalledTimes(1);
    await fill(c, "Repeat new password", "new-qa-password");
    await press("Change password");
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
    expect(c.querySelector('[aria-label="Emailed reset link"]')).toBeNull();
    expect(c.querySelector('[aria-label="New password"]')).toBeNull();
    await press("Sign in");
    expect(c.textContent).toContain("Sign in");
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
