import { BOARD_LIMITS, draftGuard, type BoardElement, type BoardReplica } from "../../../../../shared/communication/boards";
import { Field } from "../../../ui/Field";
import { showText, useDraft, type Change } from "./useBoard";

export type ItemTextProps = { element: BoardElement; replica: BoardReplica; change: Change; multiline: boolean };

// The text of one item. It saves itself after a pause and when the sheet closes. Give it the id of the item as its key
export function ItemText({ element, replica, change, multiline }: ItemTextProps) {
  const draft = useDraft(showText(element.data), element.version, (text, focus) =>
    change(() => replica.commitDraft(element.id, { text }, draftGuard({ value: text, focus }, showText))),
  );
  return <Field label="Text" multiline={multiline} maxLength={BOARD_LIMITS.textRunes} testID="board-text" {...draft} />;
}
