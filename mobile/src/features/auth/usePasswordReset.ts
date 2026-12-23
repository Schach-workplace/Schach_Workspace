import { useRef, useState } from "react";
import { workspaceLinkToken } from "../../../../shared/auth/workspaceLink";
import { client, NativeApiError } from "../../client";
import { newPasswordErrors, type PasswordErrors } from "./passwordRules";
import { describeFailure } from "./useSignIn";

export const resetTexts = {
  noEmail: "Enter your work email.",
  /** The app never says more: nobody may test which emails have an account. */
  sent: "If this email has an account, a link is on its way.",
  wholeLink: "Paste the whole link from the email.",
  oldLink: "This link does not work any more. Ask for a new one.",
};

/** newPage: tell missing internet apart. Goes away with the old pages. */
type NewPage = { newPage?: boolean };

/** Ask for a link by email. */
export function useResetLink({ server, initialEmail = "", newPage = false }: {
  server: string;
  initialEmail?: string;
} & NewPage) {
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const [noInternet, setNoInternet] = useState(false);
  const [answer, setAnswer] = useState("");
  const pending = useRef(false);

  async function submit() {
    const address = email.trim();
    if (pending.current) return;
    setEmailError(address ? "" : resetTexts.noEmail);
    if (!address) return;
    pending.current = true;
    setBusy(true);
    setMessage("");
    setFormError("");
    setNoInternet(false);
    try {
      const response = await client.publicRequest<{ message?: string }>(
        server,
        "/auth/password-reset/request",
        "POST",
        { email: address },
      );
      setAnswer(
        response.message || "If an account uses this email, a reset link is on its way.",
      );
    } catch (error) {
      const fallback = "Unable to send a reset link. Try again.";
      setMessage(error instanceof Error ? error.message : fallback);
      if (error instanceof NativeApiError && error.code === "validation")
        setEmailError(error.message);
      else if (newPage) {
        const failure = await describeFailure(error, fallback);
        setFormError(failure.formError);
        setNoInternet(failure.noInternet);
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return {
    email,
    setEmail,
    busy,
    submit,
    /** Stands under the field. */
    emailError,
    /** Stands above the button. */
    formError,
    noInternet,
    closeNoInternet: () => setNoInternet(false),
    sent: !!answer,
    sentText: resetTexts.sent,
    /** Words of the server, for the old page only. */
    message,
    answer,
  };
}

/** Choose a new password with the link from the email. */
export function useNewPassword({ server, initialLink = "", newPage = false }: {
  server: string;
  initialLink?: string;
} & NewPage) {
  const [link, setLink] = useState(initialLink);
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [linkStopped, setLinkStopped] = useState(false);
  const [errors, setErrors] = useState<PasswordErrors & { link?: string }>({});
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const [noInternet, setNoInternet] = useState(false);
  const pending = useRef(false);

  async function submit() {
    if (pending.current || done) return;
    const token = workspaceLinkToken(link, server, "reset-password");
    const found: typeof errors = newPasswordErrors(password, repeat);
    if (!token) found.link = resetTexts.wholeLink;
    setErrors(found);
    setMessage("");
    setFormError("");
    setNoInternet(false);
    if (Object.keys(found).length) return;
    pending.current = true;
    setBusy(true);
    try {
      await client.publicRequest(server, "/auth/password-reset/confirm", "POST", {
        token,
        password,
      });
      setLink("");
      setPassword("");
      setRepeat("");
      setDone(true);
    } catch (error) {
      const fallback = "Unable to change the password. Try again.";
      setMessage(error instanceof NativeApiError ? error.message : fallback);
      if (error instanceof NativeApiError && error.code === "reset_link_invalid") {
        setLink("");
        setLinkStopped(true);
        setErrors({ link: resetTexts.oldLink });
      } else if (newPage) {
        const failure = await describeFailure(
          error instanceof NativeApiError ? error : undefined,
          fallback,
        );
        setFormError(failure.formError);
        setNoInternet(failure.noInternet);
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return {
    link,
    setLink,
    /** A page opened by a good link needs no field for it. */
    showLinkField: !initialLink || linkStopped,
    password,
    setPassword,
    repeat,
    setRepeat,
    busy,
    submit,
    done,
    errors,
    formError,
    noInternet,
    closeNoInternet: () => setNoInternet(false),
    /** Words of the server, for the old page only. */
    message,
  };
}
