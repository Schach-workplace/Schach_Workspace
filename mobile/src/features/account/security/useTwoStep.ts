// M11-T02.1: the logic of two-step sign-in, for the old view (Security in the old AccountScreen) and TwoStepScreen.
// The password, the codes, the key and the recovery codes are only in this state. They are cleared in the same render in
// which the scope changes: the app goes to the back, or another person, company or right.
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { client } from "../../../client";
import { passwordTexts } from "../../auth/passwordRules";

export const twoStepTexts = {
  noCode: "Enter the 6 digits from your authenticator app.",
  noRecoveryCode: "Enter one of your recovery codes.",
  wrongPassword: "The password is not right.",
  wrongCode: "This code is not right. Wait for the next one, then try again.",
  wrongRecoveryCode: "This recovery code is not right, or it was used before.",
  tooManyTries: "Too many tries. Try again in 15 minutes.",
  notSetUp: "The server cannot check codes now. Ask your company admin.",
  changed: "Two-step sign-in was changed in the meantime. Please start again.",
  network: "We cannot reach Workplace. Check your internet, then try again.",
};

export interface TwoStepStatus {
  enabled: boolean;
  /** false: this server cannot do two-step sign-in. */
  configured: boolean;
}

export interface TwoStepErrors {
  password?: string;
  code?: string;
}

/** Where the error of the server belongs: under a field, or to the whole form. */
export function twoStepProblem(
  code: string | undefined,
  message: string,
  recovery = false,
): { errors: TwoStepErrors; form: string } {
  switch (code) {
    case "invalid_password":
      return { errors: { password: twoStepTexts.wrongPassword }, form: "" };
    case "invalid_mfa":
    case "mfa_required":
      return { errors: { code: recovery ? twoStepTexts.wrongRecoveryCode : twoStepTexts.wrongCode }, form: "" };
    case "too_many_attempts":
      return { errors: {}, form: twoStepTexts.tooManyTries };
    case "mfa_unconfigured":
      return { errors: {}, form: twoStepTexts.notSetUp };
    case "network":
      return { errors: {}, form: twoStepTexts.network };
    default:
      return { errors: {}, form: message };
  }
}

export interface TwoStepOptions {
  userId: string | undefined;
  /** Changes with the person, the company, the rights and when the app goes to the back. */
  scope: string;
  foreground: boolean;
}

const readStatus = () => client.request<TwoStepStatus>("/auth/mfa");

export function useTwoStep({ userId, scope, foreground }: TwoStepOptions) {
  const [status, setStatus] = useState<TwoStepStatus>();
  const [loadError, setLoadError] = useState<Error>();
  const [attempt, setAttempt] = useState(0);
  const [password, setPassword] = useState("");
  const [code, setCodeText] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [secret, setSecret] = useState("");
  const [uri, setUri] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<TwoStepErrors>({});
  const [formError, setFormError] = useState("");
  const [message, setMessage] = useState("");
  // Not secret. They stay when the person only looks into the authenticator app
  const [settingUp, setSettingUp] = useState(false);
  const [codesLost, setCodesLost] = useState(false);

  function clearErrors() {
    setErrors({});
    setFormError("");
    setMessage("");
  }
  function clearSecrets() {
    setPassword("");
    setCodeText("");
    setRecovery(false);
    setSecret("");
    setUri("");
    setRecoveryCodes([]);
  }

  const [seen, setSeen] = useState({ scope, userId });
  if (seen.scope !== scope || seen.userId !== userId) {
    setSeen({ scope, userId });
    const same = seen.userId === userId;
    if (!same) setSettingUp(false);
    if (!same) setCodesLost(false);
    else if (recoveryCodes.length) setCodesLost(true);
    clearSecrets();
    clearErrors();
    setStatus(undefined);
    setLoadError(undefined);
  }

  const latest = useRef("");
  useLayoutEffect(() => {
    latest.current = scope;
    return () => {
      latest.current = "";
    };
  }, [scope]);

  const received = useEffectEvent((value: TwoStepStatus) => {
    setStatus(value);
    if (!value.enabled) {
      setCodesLost(false);
      return;
    }
    // It was turned on, but the answer with the recovery codes never came
    if (settingUp && !recoveryCodes.length) setCodesLost(true);
    setSettingUp(false);
  });
  useEffect(() => {
    if (!foreground || !userId) return;
    let live = true;
    readStatus().then(
      (value) => {
        if (live) received(value);
      },
      (error: Error) => {
        if (live) setLoadError(error);
      },
    );
    return () => {
      live = false;
    };
  }, [scope, foreground, userId, attempt]);

  const pending = useRef(false);
  /** One request at a time. An answer that comes after the scope changed is not used. */
  async function send(work: (still: () => boolean) => Promise<void>): Promise<boolean> {
    if (pending.current || !status?.configured || !foreground || !userId || latest.current !== scope) return false;
    const generation = client.generation;
    const still = () => latest.current === scope && client.generation === generation;
    pending.current = true;
    setBusy(true);
    clearErrors();
    try {
      await work(still);
      return still();
    } catch (error) {
      if (!still()) return false;
      const { code: reason, message: words } = error as { code?: string; message: string };
      setMessage(words);
      setCodeText("");
      if (reason === "not_found" || reason === "version_conflict") {
        // Changed on another device, or the answer to the last try got lost
        setFormError(twoStepTexts.changed);
        setPassword("");
        setSecret("");
        setUri("");
        setStatus(undefined);
        setAttempt((n) => n + 1);
      } else {
        const problem = twoStepProblem(reason, words, recovery);
        setErrors(problem.errors);
        setFormError(problem.form);
      }
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function complete(needs: { password: boolean; code: boolean }): boolean {
    const missing: TwoStepErrors = {};
    if (needs.password && !password) missing.password = passwordTexts.noCurrent;
    if (needs.code && recovery && !code) missing.code = twoStepTexts.noRecoveryCode;
    if (needs.code && !recovery && !/^\d{6}$/.test(code)) missing.code = twoStepTexts.noCode;
    clearErrors();
    setErrors(missing);
    return !Object.keys(missing).length;
  }

  return {
    /** undefined: not read yet, or not read because of `loadError`. */
    status,
    loadError,
    readAgain: () => {
      setLoadError(undefined);
      setAttempt((n) => n + 1);
    },
    password,
    setPassword,
    code,
    setCode: (value: string) =>
      setCodeText(
        recovery ? value.replace(/\s/g, "").toLowerCase().slice(0, 32) : value.replace(/\D/g, "").slice(0, 6),
      ),
    /** The field `code` takes a recovery code. Only to turn it off. */
    recovery,
    changeRecovery: (value: boolean) => {
      setRecovery(value);
      setCodeText("");
      clearErrors();
    },
    /** The key for the authenticator app, as text and as a link that opens the app. */
    secret,
    uri,
    /** The key was made and the first code is still to come. Without `secret` it was cleared in the background. */
    settingUp: settingUp && !status?.enabled,
    recoveryCodes,
    /** It is on, but the recovery codes were cleared before the person saved them. */
    codesLost,
    busy,
    /** Errors under the fields. */
    errors,
    /** An error of the whole form, not of one field. */
    formError,
    /** Words of the server, for the old view. */
    message,

    setUp: async () => {
      if (!complete({ password: true, code: false })) return;
      await send(async (still) => {
        const result = await client.request<{ secret: string; uri?: string }>("/auth/mfa/setup", "POST", { password });
        if (!still()) return;
        clearSecrets();
        setSecret(result.secret);
        setUri(result.uri ?? "");
        setSettingUp(true);
      });
    },
    confirm: async () => {
      if (!complete({ password: false, code: true })) return;
      await send(async (still) => {
        const result = await client.request<{ recoveryCodes: string[] }>("/auth/mfa/confirm", "POST", { code });
        if (!still()) return;
        clearSecrets();
        setRecoveryCodes(result.recoveryCodes);
        setCodesLost(false);
        setSettingUp(false);
        setStatus({ enabled: true, configured: true });
      });
    },
    /** Back to the first step. The key that was made is not used. */
    startAgain: () => {
      if (pending.current) return;
      setSettingUp(false);
      clearSecrets();
      clearErrors();
    },
    codesSaved: () => setRecoveryCodes([]),
    /** Marks what is missing. Before the question "Turn off?". */
    readyToTurnOff: () => complete({ password: true, code: true }),
    /** true: it is off now. */
    turnOff: () =>
      send(async (still) => {
        await client.request(
          "/auth/mfa/disable",
          "POST",
          recovery ? { password, recoveryCode: code } : { password, code },
        );
        if (!still()) return;
        clearSecrets();
        setCodesLost(false);
        setStatus({ enabled: false, configured: true });
      }),
  };
}
