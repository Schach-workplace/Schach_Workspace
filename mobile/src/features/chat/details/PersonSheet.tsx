import { useState } from "react";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { RadioRow } from "../../../ui/RadioRow";
import { Sheet } from "../../../ui/Sheet";
import type { ConversationMember } from "../logic/conversationRights";
import { ROLE_WORDS, type ChatRole } from "./useChatDetails";

export type PersonSheetProps = {
  person: ConversationMember | null; // null: closed
  name: string;
  busy?: boolean;
  error?: string;
  onMessage: () => void;
  // A row without its function is not shown: this person may not do it
  onRole?: (role: ChatRole) => void;
  onOwner?: () => void;
  onRemove?: () => void;
  onReport?: () => void;
  onClose: () => void;
};

const ROLES: { role: ChatRole; label: string; detail: string }[] = [
  { role: "member", label: "Member", detail: "Reads and writes" },
  { role: "moderator", label: "Moderator", detail: "Also adds and removes people" },
  { role: "viewer", label: "Can only read", detail: "Reads, but cannot write" },
];

// M7-T13.2: what can be done with one person of a chat
export function PersonSheet({
  person: now,
  name: nowName,
  busy = false,
  error,
  onMessage,
  onRole,
  onOwner,
  onRemove,
  onReport,
  onClose,
}: PersonSheetProps) {
  const [step, setStep] = useState<"menu" | "role" | "owner" | "remove">("menu");
  const [last, setLast] = useState({ person: now, name: nowName });
  const open = !!now;
  // The words stay while the sheet goes down. A new person starts at the first step
  if (now && (last.person !== now || last.name !== nowName)) {
    setLast({ person: now, name: nowName });
    if (last.person?.userId !== now.userId) setStep("menu");
  }
  const { person, name } = now ? { person: now, name: nowName } : last;
  const asks = open && (step === "owner" || step === "remove");
  return (
    <Sheet
      open={open}
      title={step === "role" ? `Role of ${name}` : name}
      onClose={onClose}
      busy={busy}
      error={asks ? undefined : error || undefined}
    >
      {step === "role" ? (
        ROLES.map(({ role, label, detail }) => (
          <RadioRow
            key={role}
            label={label}
            detail={detail}
            selected={person?.role === role}
            onPress={() => {
              if (busy) return;
              if (person?.role === role) onClose();
              else onRole?.(role);
            }}
          />
        ))
      ) : (
        <>
          <MenuRow icon={icons.message} label="Send a message" onPress={onMessage} testID="person-message" />
          {onRole ? (
            <MenuRow
              icon={icons.reviewer}
              label="Role"
              detail={ROLE_WORDS[person?.role ?? ""] ?? "Member"}
              onPress={() => setStep("role")}
              testID="person-role"
            />
          ) : null}
          {onOwner ? (
            <MenuRow icon={icons.account} label="Make owner" onPress={() => setStep("owner")} testID="person-owner" />
          ) : null}
          {onRemove ? (
            <MenuRow
              icon={icons.removedPerson}
              label="Remove from this chat"
              danger
              onPress={() => setStep("remove")}
              testID="person-remove"
            />
          ) : null}
          {onReport ? (
            <MenuRow icon={icons.missing} label="Report" danger onPress={onReport} testID="person-report" />
          ) : null}
        </>
      )}
      <ConfirmSheet
        open={asks}
        title={step === "owner" ? `Make ${name} the owner?` : `Remove ${name} from this chat?`}
        detail={
          step === "owner"
            ? "You become a member. Only the new owner can give the chat back to you."
            : `${name} gets no new messages of this chat. You can add this person again later.`
        }
        confirmLabel={step === "owner" ? "Make owner" : "Remove"}
        danger={step === "remove"}
        busy={busy}
        busyLabel={step === "owner" ? "Changing…" : "Removing…"}
        error={error || undefined}
        onConfirm={() => (step === "owner" ? onOwner?.() : onRemove?.())}
        onClose={() => setStep("menu")}
      />
    </Sheet>
  );
}
