import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { BackHandler, Platform } from "react-native";
import { consumeAccessLink } from "../../accessLink";
import { client, NativeApiError } from "../../client";
import { configuredServer, expoGoServerPinned, isStagingBuild } from "../../serverConfig";

/** The part of the workspace that sign-in needs. The page passes it in. */
export interface SignInWorkspace {
  session: object | null;
  restoring: boolean;
  error: string;
  setError: (message: string) => void;
  signIn: (
    endpoint: string,
    email: string,
    password: string,
    code: string,
    recovery: string,
  ) => Promise<void>;
}

export type SignInPage = "sign_in" | "code" | "forgot" | "new_password" | "join";
export type SignInReason = "session_ended" | "server_not_told" | "account_ready";
export type SignInField = "server" | "email" | "password" | "code";

export interface SignInOptions {
  /**
   * The new page: every empty field gets its own error and nothing is sent,
   * errors arrive in formError, and missing internet is told apart. The old
   * page sends everything and shows workspace.error. Goes away with it.
   */
  newPage?: boolean;
  /** Why the app opened this page, when the app knows it. */
  reason?: SignInReason;
  /**
   * A signed-in person opened a link from an email. This page goes away at
   * once, so the app must say it.
   */
  onLinkRefused?: (text: string) => void;
}

export const signInReasonTexts: Record<SignInReason, string> = {
  session_ended: "Your sign-in has ended. Please sign in again.",
  server_not_told: "You are signed out on this phone. We could not tell the server.",
  account_ready: "Your account is ready. Sign in.",
};

export const accessLinkTexts = {
  old: "This link does not work any more. Ask for a new one.",
  signedIn: "Sign out first to use this link.",
  busy: "The link did not open. Open it again from your email.",
};

export const serverSilentText = "The server does not answer. Try again in a few minutes.";

// What Workspace.signOut says today. It is the only sign that the server was
// not told, until the workspace gives the reason itself (M2-T09.3).
const signedOutUnconfirmed =
  "Signed out on this device. Workspace could not confirm server sign-out.";

async function phoneHasNoInternet() {
  try {
    const network = await import("expo-network");
    return (await network.getNetworkStateAsync()).isConnected === false;
  } catch {
    // Without an answer from the phone, do not blame the internet.
    return false;
  }
}

/** One error for a whole form. Missing internet has no text: it opens a sheet. */
export async function describeFailure(error: unknown, fallback: string) {
  if (!(error instanceof NativeApiError))
    return { formError: error instanceof Error ? error.message : fallback, noInternet: false };
  if (error.code === "mfa_unconfigured")
    return {
      formError: "The server cannot check codes now. Ask your company admin.",
      noInternet: false,
    };
  if (error.code !== "network") return { formError: error.message, noInternet: false };
  const noInternet = await phoneHasNoInternet();
  return { formError: noInternet ? "" : serverSilentText, noInternet };
}

export function useSignIn(
  workspace: SignInWorkspace,
  { newPage = false, reason: openedBecause, onLinkRefused }: SignInOptions = {},
) {
  const { session, restoring, setError } = workspace;
  // Distribution builds sign in to the configured server; only development
  // builds may type a server (or override the configured one).
  const configured = configuredServer();
  const staging = isStagingBuild();
  const development =
    typeof __DEV__ !== "undefined" && __DEV__ && !expoGoServerPinned() && !staging;
  const [customServer, setCustomServer] = useState(!configured);
  const [endpoint, setEndpoint] = useState(client.endpoint || configured);
  const server = customServer ? endpoint : configured;

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verification, setVerification] = useState<"authenticator" | "recovery" | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<SignInField, string>>>({});
  const [formError, setFormError] = useState("");
  const [noInternet, setNoInternet] = useState(false);

  const [forgot, setForgot] = useState(false);
  const [joining, setJoining] = useState(false);
  const [accountReady, setAccountReady] = useState(false);

  const { accessLink } = useLocalSearchParams<{ accessLink?: string }>();
  const handledLink = useRef("");
  const [received, setReceived] = useState<ReturnType<typeof consumeAccessLink>>();
  const [linkProblem, setLinkProblem] = useState("");
  const tellLinkRefused = useEffectEvent((text: string) => onLinkRefused?.(text));
  useEffect(() => {
    if (!accessLink || restoring || handledLink.current === accessLink) return;
    handledLink.current = accessLink;
    const value = consumeAccessLink(accessLink, server);
    if (!value || session || pending.current) {
      const problem =
        !value ? accessLinkTexts.old : session ? accessLinkTexts.signedIn : accessLinkTexts.busy;
      setLinkProblem(problem);
      if (session) tellLinkRefused(problem);
      return;
    }
    setLinkProblem("");
    setReceived(value);
    setJoining(value.route === "invitation");
    setForgot(value.route === "reset-password");
    setPassword("");
    setVerification(null);
    setCode("");
  }, [accessLink, server, restoring, session]);

  // Offer "Forgot password?" only when this server can send email.
  const [resetServer, setResetServer] = useState("");
  useEffect(() => {
    let live = true;
    const target = server.trim();
    const timer = setTimeout(() => {
      if (!target) return;
      void client
        .publicRequest<{ available?: boolean }>(target, "/auth/password-reset")
        .then((r) => live && setResetServer(r.available ? target : ""))
        .catch(() => live && setResetServer(""));
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [server]);

  const page: SignInPage = joining
    ? "join"
    : forgot && received?.route === "reset-password"
      ? "new_password"
      : forgot && resetServer
        ? "forgot"
        : verification
          ? "code"
          : "sign_in";

  function clearOwnErrors() {
    setFieldErrors({});
    setFormError("");
    setNoInternet(false);
  }
  function changeVerification(method: typeof verification) {
    setVerification(method);
    setCode("");
    clearOwnErrors();
    setError("");
  }
  /** One page back. Leaving the code page clears the password and the code. */
  function back() {
    if (pending.current) return;
    setReceived(undefined);
    if (joining) setJoining(false);
    else if (forgot && page !== "code") setForgot(false);
    else {
      setForgot(false);
      setPassword("");
      changeVerification(null);
    }
  }
  const systemBack = useEffectEvent(() => {
    back();
    return true;
  });
  useEffect(() => {
    if (Platform.OS !== "android" || session || (!forgot && !joining && !verification)) return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => systemBack());
    return () => listener.remove();
  }, [forgot, joining, verification, session]);

  const codeReady = verification === "authenticator" ? /^\d{6}$/.test(code) : !!code;

  function missingFields() {
    const missing: typeof fieldErrors = {};
    if (verification) {
      if (!codeReady)
        missing.code =
          verification === "authenticator" ? "Type the 6 digits." : "Type a recovery code.";
      return missing;
    }
    if (!server.trim()) missing.server = "Enter the company server.";
    if (!email.trim()) missing.email = "Enter your email or employee ID.";
    if (!password) missing.password = "Enter your password.";
    return missing;
  }

  /** Sends once, however often it is pressed. Also "Try again". */
  async function submit() {
    if (pending.current) return;
    if (newPage) {
      const missing = missingFields();
      clearOwnErrors();
      setFieldErrors(missing);
      if (Object.keys(missing).length) return;
    } else if (verification && !codeReady) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await workspace.signIn(
        server,
        email,
        password,
        verification === "authenticator" ? code : "",
        verification === "recovery" ? code : "",
      );
      setPassword("");
      setCode("");
    } catch (error) {
      if (error instanceof NativeApiError) {
        if (error.code === "mfa_required" && !verification) {
          changeVerification("authenticator");
          return;
        }
        if (verification && ["invalid_credentials", "inactive_account"].includes(error.code)) {
          changeVerification(null);
          setPassword("");
        } else if (error.code === "invalid_mfa") {
          setCode("");
        }
      }
      if (newPage) {
        const failure = await describeFailure(error, "Unable to sign in.");
        setFormError(failure.formError);
        setNoInternet(failure.noInternet);
      } else setError(error instanceof Error ? error.message : "Unable to sign in.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  /** The join page is done: a new account, a known account, or just back. */
  function finishJoin(invitedEmail?: string, created?: boolean) {
    setReceived(undefined);
    if (invitedEmail) setEmail(invitedEmail);
    setPassword("");
    clearOwnErrors();
    setError("");
    setAccountReady(!!created);
    setJoining(false);
  }
  function finishReset() {
    setReceived(undefined);
    setForgot(false);
  }

  const reason: SignInReason | null = accountReady
    ? "account_ready"
    : (openedBecause ??
      (workspace.error === signedOutUnconfirmed ? "server_not_told" : null));

  return {
    page,
    back,
    // Why the page opened
    reason,
    reasonText: reason ? signInReasonTexts[reason] : "",
    /** Why a link from an email opened nothing. */
    linkProblem,
    // The form
    email,
    setEmail,
    password,
    setPassword,
    busy,
    submit,
    fieldErrors,
    formError,
    /** The phone has no internet. Nothing is wrong with what was typed. */
    noInternet,
    closeNoInternet: () => setNoInternet(false),
    // Two-step code
    verification,
    changeVerification,
    code,
    setCode: (value: string) =>
      setCode(
        verification === "authenticator"
          ? value.replace(/\D/g, "").slice(0, 6)
          : value.trim().toLowerCase().slice(0, 32),
      ),
    codeReady,
    // Server
    server,
    staging,
    showServerField: customServer,
    endpoint,
    setEndpoint,
    canChangeServer: development && !customServer,
    changeServer: () => setCustomServer(true),
    // Forgot password
    canResetPassword: !!resetServer && resetServer === server.trim(),
    resetServer,
    openForgot: () => {
      clearOwnErrors();
      setForgot(true);
    },
    finishReset,
    // Invitation
    canJoin: !!server.trim(),
    openJoin: () => {
      clearOwnErrors();
      setJoining(true);
    },
    finishJoin,
    /** A link from an email: number for the key, and the link for the page. */
    received,
  };
}

export type SignIn = ReturnType<typeof useSignIn>;
