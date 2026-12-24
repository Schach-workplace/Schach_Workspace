// M9-T10.4: what can be done with one person: only what the server allows. Remove and Make host ask first.
import { useState } from "react";
import {
  participantActions,
  type ModerationMe,
  type OfferedAction,
} from "../../../../../shared/communication/meetingModeration";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { Sheet } from "../../../ui/Sheet";
import { actionWords, type PersonRow } from "./meetingPeople";

/** The actions of the host for this person. Empty for everybody without the right. */
export const hostActions = (row: PersonRow, me: ModerationMe | undefined, userId: string): OfferedAction[] =>
  me && row.participant ? participantActions(me, row.participant, userId) : [];

export type PersonActionsSheetProps = {
  row: PersonRow;
  actions: readonly OfferedAction[];
  onClose: () => void;
  /** true: the server did it. */
  onAction: (action: OfferedAction) => Promise<boolean>;
  /** Left out: this tile cannot be pinned. */
  onPin?: () => void;
  /** Left out for myself and for guests. */
  onMessage?: () => void;
  onLowerHand?: () => void;
  /** The key of the action that runs now. */
  busy: string;
  error?: string;
};

const QUESTION: Partial<Record<OfferedAction["action"], (name: string) => { title: string; detail: string }>> = {
  remove: (name) => ({
    title: `Remove ${name}?`,
    detail: `${name} leaves the meeting now and can join again only when a host lets them back in.`,
  }),
  transfer_host: (name) => ({
    title: `Make ${name} the host?`,
    detail: "You are not the host any more then.",
  }),
};

export function PersonActionsSheet({
  row,
  actions,
  onClose,
  onAction,
  onPin,
  onMessage,
  onLowerHand,
  busy,
  error,
}: PersonActionsSheetProps) {
  const [asking, setAsking] = useState<OfferedAction | null>(null);
  const { name, you, tile } = row;
  const run = async (action: OfferedAction) => {
    if (await onAction(action)) onClose();
  };
  // The right can end while the question is open
  const asked = asking && actions.some(({ action }) => action === asking.action) ? asking : null;
  const question = asked && QUESTION[asked.action]?.(name);
  const words = asked && actionWords(asked.action, name, you);
  if (asked && question && words) {
    return (
      <ConfirmSheet
        open
        title={question.title}
        detail={question.detail}
        confirmLabel={words.label}
        confirmIcon={words.icon}
        danger={words.danger}
        busy={!!busy}
        error={error}
        onConfirm={() => void run(asked)}
        onClose={() => setAsking(null)}
      />
    );
  }
  return (
    <Sheet open title={you ? "You" : name} onClose={onClose} busy={!!busy} error={error}>
      {onLowerHand ? (
        <MenuRow icon={icons.raiseHand} label="Lower the hand" onPress={onLowerHand} testID="person-lower-hand" />
      ) : null}
      {onMessage ? (
        <MenuRow
          icon={icons.message}
          label="Message"
          detail="Opens your chat. The meeting keeps running"
          onPress={onMessage}
          testID="person-message"
        />
      ) : null}
      {onPin ? (
        <MenuRow
          icon={icons.fullScreen}
          label={tile?.pinned ? "Unpin" : "Pin"}
          detail={tile?.pinned ? "The tile goes back between the others" : "Always the first tile, only for you"}
          onPress={onPin}
          testID="person-pin"
        />
      ) : null}
      {actions.map((action) => {
        const shown = actionWords(action.action, name, you);
        if (!shown) return null;
        return (
          <MenuRow
            key={action.action}
            icon={shown.icon}
            label={shown.label}
            detail={shown.detail}
            danger={shown.danger}
            onPress={() => (QUESTION[action.action] ? setAsking(action) : void run(action))}
            testID={`person-${action.action}`}
          />
        );
      })}
    </Sheet>
  );
}
