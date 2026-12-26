// A page of a call is drawn in the window on top (calls/stage/callOutlet.tsx), one step after its owner. A text that
// the owner keeps comes back to the field late, and React Native then puts the old words over a letter that was typed
// meanwhile: "Welcome" became "Wlcome". So the words live beside the field, and the owner only hears of them.
// The owner takes every word as it is: not for a field that corrects what the person types.
import { useState } from "react";

export function useOwnText(value: string, onChangeText: ((words: string) => void) | undefined) {
  // sent: what the owner has heard and not yet given back
  const [own, setOwn] = useState<{ words: string; value: string; sent: string[] }>({ words: value, value, sent: [] });
  let { words } = own;
  if (own.value !== value) {
    const heard = own.sent.indexOf(value);
    // Not our own words: the owner emptied the field after sending, or put another text in
    if (heard < 0) words = value;
    setOwn({ words, value, sent: heard < 0 ? [] : own.sent.slice(heard + 1) });
  }
  return {
    value: words,
    onChangeText: (next: string) => {
      setOwn((old) => ({ ...old, words: next, sent: [...old.sent, next] }));
      onChangeText?.(next);
    },
  };
}
