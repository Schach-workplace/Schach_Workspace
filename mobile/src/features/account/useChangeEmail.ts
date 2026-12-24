// M11-T03.1: the logic of the email change, for the old view (AccountEmail) and the page ChangeEmail that waits for its
// drawing. A code that is still waiting comes from the server, so it is there again after a restart. The password and
// the code are only in this state: they are cleared after every answer and end with the page.
import { useEffect, useRef, useState } from "react";
import { client } from "../../client";
import { passwordTexts } from "../auth/passwordRules";

export const emailTexts = {
  noEmail: "Enter the new email.",
  noCode: "Enter the 6 numbers from the email.",
  used: "Another account already uses this email.",
  wrongCode: "This code is wrong or too old. Check it, or ask for a new one.",
  tooManyCodes: "Too many wrong codes. Ask for a new code.",
  switchedOff: "Your administrator has switched off email changes.",
  noMail: "We cannot send a code now. Ask your administrator.",
  tooManyTries: "Too many tries. Try again in 15 minutes.",
};

export interface EmailStatus {
  enabled: boolean;
  mailAvailable: boolean;
  pendingEmail?: string;
}

export interface EmailErrors {
  email?: string;
  password?: string;
  code?: string;
}

/** Where the error of the server belongs: under a field, or to the whole form. */
export function emailProblem(code: string | undefined, message: string): { errors: EmailErrors; form: string } {
  const field = (errors: EmailErrors) => ({ errors, form: "" });
  const form = (text: string) => ({ errors: {}, form: text });
  switch (code) {
    case "invalid_password":
      return field({ password: passwordTexts.wrongCurrent });
    case "email_unavailable":
      return field({ email: emailTexts.used });
    case "email_code_invalid":
      return field({ code: emailTexts.wrongCode });
    case "email_code_attempts_exceeded":
      return form(emailTexts.tooManyCodes);
    case "email_change_disabled":
      return form(emailTexts.switchedOff);
    case "email_delivery_unavailable":
      return form(emailTexts.noMail);
    case "too_many_attempts":
      return form(emailTexts.tooManyTries);
    default:
      return form(message);
  }
}

export interface ChangeEmailOptions {
  userId: string | undefined;
  company: string;
  foreground: boolean;
  /** Reads the session and the company again after the change. */
  onChanged: () => Promise<void>;
}

export function useChangeEmail({ userId, company, foreground, onChanged }: ChangeEmailOptions) {
  const [status, setStatus] = useState<EmailStatus>();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<EmailErrors>({});
  const [formError, setFormError] = useState("");
  const [message, setMessage] = useState("");
  const [saved, setSaved] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const generation = client.generation;

  useEffect(() => {
    let live = true;
    void client
      .request<EmailStatus>("/auth/email")
      .then((value) => {
        if (live) setStatus(value);
      })
      .catch((error: Error) => {
        if (live) setMessage(error.message);
      });
    return () => {
      live = false;
    };
  }, [attempt]);

  function clearErrors() {
    setErrors({});
    setFormError("");
    setMessage("");
  }

  async function submit() {
    if (!status?.enabled || pending.current || !foreground || !userId || generation !== client.generation) return;
    clearErrors();
    const missing: EmailErrors = {};
    if (status.pendingEmail) {
      if (!/^\d{6}$/.test(code)) missing.code = emailTexts.noCode;
    } else {
      if (!status.mailAvailable) {
        setFormError(emailTexts.noMail);
        return;
      }
      if (!email.trim()) missing.email = emailTexts.noEmail;
      if (!password) missing.password = passwordTexts.noCurrent;
    }
    if (Object.keys(missing).length) {
      setErrors(missing);
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      if (status.pendingEmail) {
        const result = await client.request<{ email: string }>("/auth/email/confirm", "POST", {
          expectedUserId: userId,
          code,
        });
        if (generation !== client.generation) return;
        setSaved(result.email);
        setStatus({ ...status, pendingEmail: undefined });
        try {
          await onChanged();
        } catch {
          const text = "Email changed. Reopen Workspace to refresh your account details.";
          setMessage(text);
          setFormError(text);
        }
      } else {
        const result = await client.request<{ pendingEmail: string }>("/auth/email/request", "POST", {
          expectedUserId: userId,
          companyId: company,
          email: email.trim(),
          currentPassword: password,
        });
        setStatus({ ...status, pendingEmail: result.pendingEmail });
        setSaved("");
        setEmail("");
      }
    } catch (error) {
      const { code: reason, message: words } = error as { code?: string; message: string };
      const problem = emailProblem(reason, words);
      setMessage(words);
      setErrors(problem.errors);
      setFormError(problem.form);
      if (reason === "email_change_disabled") setStatus({ ...status, enabled: false });
      if (reason === "email_code_attempts_exceeded" || reason === "email_unavailable")
        setStatus({ ...status, pendingEmail: undefined });
    } finally {
      setPassword("");
      setCode("");
      setBusy(false);
      pending.current = false;
    }
  }

  return {
    /** undefined: not read yet, or not read because of `message`. pendingEmail: a code is waiting, so step 2. */
    status,
    /** Reads the status again after it failed. */
    readAgain: () => {
      clearErrors();
      setAttempt((n) => n + 1);
    },
    email,
    setEmail,
    password,
    setPassword,
    code,
    setCode: (value: string) => setCode(value.replace(/\D/g, "").slice(0, 6)),
    busy,
    /** Errors under the fields. */
    errors,
    /** An error of the whole form, not of one field. */
    formError,
    /** Words of the server, for the old view. */
    message,
    /** The new email, after the change. */
    saved,
    submit,
    /** Back to step 1, with the same address in the field. */
    startAgain: () => {
      if (!status) return;
      setEmail(status.pendingEmail ?? "");
      setCode("");
      clearErrors();
      setStatus({ ...status, pendingEmail: undefined });
    },
  };
}
