// M11-T01.3: asks before sign-out and names the work that would be lost. The sign-out itself, with everything it clears
// from the phone, is signOut of the workspace. It also works without internet. The call is today's call state (M8 later).
import { useState } from "react";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { keptForms } from "../shell/keepForm";
import { useWaitingCount } from "../shell/useWaitingItems";
import { useWorkspace } from "../shell/WorkspaceProvider";

export type SignOutSheetProps = {
  open: boolean;
  onClose: () => void;
};

export function SignOutSheet({ open, onClose }: SignOutSheetProps) {
  const { call, signOut, setError } = useWorkspace();
  const waiting = useWaitingCount();
  const [busy, setBusy] = useState(false);
  const lost = open ? whatIsLost({ waiting, call: !!call, form: keptForms.unsaved }) : "";

  async function leave() {
    setBusy(true);
    try {
      await signOut();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Sign out did not work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmSheet
      open={open}
      title="Sign out of this phone?"
      detail="Messages that are still waiting to send will be lost. You can sign in again at any time."
      cancelLabel="Stay signed in"
      confirmLabel="Sign out"
      confirmIcon={icons.signOut}
      busy={busy}
      busyLabel="Signing out…"
      onConfirm={() => void leave()}
      onClose={onClose}
    >
      {lost ? <Notice icon={icons.missing} text={lost} /> : null}
    </ConfirmSheet>
  );
}

/** What there is to lose now. "" when there is nothing. */
export function whatIsLost({ waiting, call, form }: { waiting: number; call: boolean; form: boolean }): string {
  return [
    waiting === 1 ? "1 message is not sent yet." : waiting > 1 ? `${waiting} messages are not sent yet.` : "",
    form ? "A form is not saved yet and will be cleared." : "",
    call ? "Your current call ends." : "",
  ]
    .filter(Boolean)
    .join(" ");
}
