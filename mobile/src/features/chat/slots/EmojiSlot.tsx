import { EmojiDrawer } from "../emoji/EmojiDrawer";
import { useRecentEmoji } from "../emoji/useRecentEmoji";
import { useBackKey } from "../viewer/useBackKey";

export type EmojiSlotProps = {
  open: boolean;
  onEmoji: (emoji: string) => void; // into the text, at the caret
  onErase: () => void;
  onKeyboard: () => void; // closes the drawer and opens the keyboard
  onClose?: () => void; // the back key of Android: closes the drawer only. Left out: it does onKeyboard
};

export const emojiReady: boolean = true;

// M7-T07: the emoji drawer under the message box. The icon in the message box goes back to the keyboard
export function EmojiSlot({ open, ...drawer }: EmojiSlotProps) {
  useRecentEmoji(); // read from the phone before the drawer opens
  return open ? <OpenDrawer {...drawer} /> : null;
}

function OpenDrawer({ onEmoji, onErase, onKeyboard, onClose = onKeyboard }: Omit<EmojiSlotProps, "open">) {
  useBackKey(onClose);
  return <EmojiDrawer onEmoji={onEmoji} onErase={onErase} />;
}
