import { useEffect, useEffectEvent, useRef, useState } from "react";
import { workspaceLinkToken } from "../../../../shared/auth/workspaceLink";
import { workspaceRoleLabels } from "../../../../shared/workspaceNavigation";
import { client, NativeApiError } from "../../client";
import { newPasswordErrors, passwordError, type PasswordErrors } from "./passwordRules";
import { describeFailure } from "./useSignIn";

interface Preview {
  invitation: {
    email: string;
    companyName: string;
    role: string;
    title?: string;
    invitedByName?: string;
    employeeName?: string;
    expiresAt?: string;
  };
  accountExists: boolean;
}

export const joinTexts = {
  wholeLink: "Paste the whole link from your invitation.",
  noName: "Enter your name.",
};
export const maxNameLength = 120;

export function useJoinInvitation({
  server,
  initialLink = "",
  onSignIn,
  signIn,
  newPage = false,
}: {
  server: string;
  initialLink?: string;
  /** Opens the sign-in page, with the email and whether the account is new. */
  onSignIn: (email?: string, created?: boolean) => void;
  /** Signs the new person in. Without it, or when it fails, onSignIn is called. */
  signIn?: (email: string, password: string) => Promise<void>;
  /**
   * The new page: a complete link is checked at once, a name set by the
   * company is used, the password is typed once, and missing internet is told
   * apart. The old page does none of it. Goes away with it.
   */
  newPage?: boolean;
}) {
  const [link, setLink] = useState(initialLink);
  const [reviewed, setReviewed] = useState<{ token: string; preview: Preview } | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<PasswordErrors & { link?: string; name?: string }>({});
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const [noInternet, setNoInternet] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const invitation = reviewed?.preview.invitation;
  const fixedName = (newPage && invitation?.employeeName) || "";

  function fieldErrors() {
    const found: typeof errors = newPage
      ? { password: passwordError(password) || undefined }
      : newPasswordErrors(password, repeat);
    if (!fixedName && !name.trim()) found.name = joinTexts.noName;
    return found;
  }

  async function check(token: string) {
    const preview = await client.publicRequest<Preview>(server, "/invitations/preview", "POST", {
      token,
    });
    if (!mounted.current) return;
    setReviewed({ token, preview });
    setLink("");
  }
  async function join(token: string) {
    const typed = password;
    const result = await client.publicRequest<{ email: string }>(
      server,
      "/invitations/join",
      "POST",
      { token, name: fixedName || name.trim(), password: typed },
    );
    if (!mounted.current) return;
    setPassword("");
    setRepeat("");
    if (signIn) {
      try {
        await signIn(result.email, typed);
        return;
      } catch {
        // The account exists now. The person signs in by hand.
        if (!mounted.current) return;
      }
    }
    setReviewed(null);
    onSignIn(result.email, true);
  }

  async function run(typedLink: string) {
    if (pending.current) return;
    const token = reviewed?.token ?? workspaceLinkToken(typedLink, server, "invitation");
    const found = !token ? { link: joinTexts.wholeLink } : reviewed ? fieldErrors() : {};
    setErrors(found);
    setMessage("");
    setFormError("");
    setNoInternet(false);
    if (Object.values(found).some(Boolean)) return;
    pending.current = true;
    setBusy(true);
    try {
      if (reviewed) await join(token);
      else await check(token);
    } catch (error) {
      if (!mounted.current) return;
      setMessage((error as Error).message);
      if (!newPage) return;
      const code = error instanceof NativeApiError ? error.code : "";
      if (reviewed && ["account_exists", "invitation_invalid"].includes(code)) {
        // Known account: the page asks to sign in. Dead link: it asks for a new one.
        setPassword("");
        setReviewed(
          code === "account_exists"
            ? { token, preview: { ...reviewed.preview, accountExists: true } }
            : null,
        );
      }
      const failure = await describeFailure(error, "Unable to join. Try again.");
      if (!mounted.current) return;
      setFormError(code === "account_exists" ? "" : failure.formError);
      setNoInternet(failure.noInternet);
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  /** Opens the sign-in page with the invited email. */
  const openSignIn = () => onSignIn(invitation?.email);

  const checkFirstLink = useEffectEvent(() => {
    if (newPage && initialLink) void run(initialLink);
  });
  useEffect(() => {
    let open = true;
    void Promise.resolve().then(() => {
      if (open) checkFirstLink();
    });
    return () => {
      open = false;
    };
  }, []);

  return {
    link,
    setLink: (value: string) => {
      setLink(value);
      if (newPage && !reviewed && workspaceLinkToken(value, server, "invitation")) void run(value);
    },
    /** The company card. Null until the server has checked the link. */
    card: invitation
      ? {
          companyName: invitation.companyName,
          invitedBy: invitation.invitedByName ?? "",
          email: invitation.email,
          role: workspaceRoleLabels[invitation.role] ?? invitation.role,
          title: invitation.title ?? "",
          expiresAt: invitation.expiresAt ?? "",
        }
      : null,
    accountExists: !!reviewed?.preview.accountExists,
    /** Set by the company. The person cannot change it. */
    fixedName,
    name,
    setName,
    password,
    setPassword,
    repeat,
    setRepeat,
    busy,
    /** Checks the link, then joins. A known account signs in instead. Sends once, however often it is pressed. */
    submit: async () => {
      if (reviewed?.preview.accountExists) openSignIn();
      else await run(link);
    },
    openSignIn,
    errors,
    formError,
    noInternet,
    closeNoInternet: () => setNoInternet(false),
    /** Words of the server, for the old page only. */
    message,
  };
}
