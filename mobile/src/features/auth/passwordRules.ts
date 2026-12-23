import { useRef, useState } from "react";
import { newPasswordProblem, passwordRequirement } from "../../../../shared/auth/password";
import { client } from "../../client";

export { passwordRequirement };

/** One clear text for each case. Each stands under the field it is about. */
export const passwordTexts = {
  noCurrent: "Enter your current password.",
  noTemporary: "Enter your temporary password.",
  tooShort: passwordRequirement,
  tooLong: "This password is too long. Choose a shorter one.",
  different: "The two passwords are not the same.",
  notNew: "Choose a password you are not using now.",
  wrongCurrent: "This password is not correct.",
};

export interface PasswordErrors {
  current?: string;
  password?: string;
  repeat?: string;
}

/** The rule of the server: at least 8 characters, at most 256 bytes. */
export function passwordError(password: string) {
  const problem = newPasswordProblem(password);
  if (!problem) return "";
  return problem === passwordRequirement ? passwordTexts.tooShort : passwordTexts.tooLong;
}

/** New password typed twice (NewPassword, FirstPassword, ChangePassword). */
export function newPasswordErrors(password: string, repeat: string): PasswordErrors {
  const problem = passwordError(password);
  if (problem) return { password: problem };
  return password === repeat ? {} : { repeat: passwordTexts.different };
}

export function changePasswordErrors(
  current: string,
  next: string,
  repeat: string,
  temporary = false,
): PasswordErrors {
  const errors = newPasswordErrors(next, repeat);
  if (!errors.password && !errors.repeat && current && next === current)
    errors.password = passwordTexts.notNew;
  if (!current)
    errors.current = temporary ? passwordTexts.noTemporary : passwordTexts.noCurrent;
  return errors;
}

/** The one line of the old password form. Goes away with it. */
export function changePasswordProblem(current: string, next: string, repeat: string) {
  if (!current) return "Enter your current password.";
  const problem = newPasswordProblem(next);
  if (problem) return problem;
  if (next !== repeat) return "The new passwords do not match.";
  if (next === current) return "Choose a password you are not using now.";
  return "";
}

/** The one line of the old reset and invitation pages. Goes away with them. */
export function oldPasswordText(errors: PasswordErrors) {
  if (errors.password === passwordTexts.tooLong) return "Use at most 256 UTF-8 bytes.";
  return errors.password || (errors.repeat ? "The two passwords do not match." : "");
}

/**
 * Change the password with the current one. With onRequiredChange it is the
 * first password after a temporary one: the session is checked afterwards, and
 * when only that check fails, submit checks again and never sends twice.
 */
export function useChangePassword(onRequiredChange?: () => Promise<void>) {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<PasswordErrors>({});
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const [unreachable, setUnreachable] = useState(false);
  const [done, setDone] = useState(false);
  const pending = useRef(false);
  const checkAgain = done && !!onRequiredChange;

  async function submit() {
    if (pending.current) return;
    if (!checkAgain) {
      const found = changePasswordErrors(current, password, repeat, !!onRequiredChange);
      setErrors(found);
      setFormError("");
      if (Object.keys(found).length) return;
    }
    pending.current = true;
    setBusy(true);
    setMessage("");
    setFormError("");
    setUnreachable(false);
    try {
      if (done && onRequiredChange) {
        await onRequiredChange();
        return;
      }
      await client.request("/auth/password", "POST", {
        currentPassword: current,
        newPassword: password,
      });
      setCurrent("");
      setPassword("");
      setRepeat("");
      setDone(true);
      await onRequiredChange?.();
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : "";
      const text =
        error instanceof Error ? error.message : "Unable to change the password. Try again.";
      setMessage(text);
      setUnreachable(code === "network");
      if (code === "invalid_password") setErrors({ current: passwordTexts.wrongCurrent });
      else setFormError(text);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return {
    current,
    setCurrent: (value: string) => {
      setCurrent(value);
      setDone(false);
    },
    password,
    setPassword,
    repeat,
    setRepeat,
    busy,
    /** Errors under the fields, after the button was pressed. */
    errors,
    /** An error of the whole form, not of one field. */
    formError,
    /** Words of the server, for the old page only. */
    message,
    /** No answer at all: no internet, or a silent server. */
    unreachable,
    done,
    /** The password is saved, only the check failed: the button says so. */
    checkAgain,
    submit,
  };
}
