import { setStringAsync } from "expo-clipboard";
import type { SayMessage } from "./Message";

// Copies a text and says so. `label` is the name of the thing: "Link" becomes "Link copied".
// `say` comes from useMessage(), because a helper cannot read it itself. True: it was copied.
export async function copyText(text: string, label: string, say: SayMessage): Promise<boolean> {
  const copied = await setStringAsync(text).catch(() => false);
  if (copied) say({ kind: "done", title: `${label} copied` });
  else
    say({
      kind: "failed",
      title: `${label} not copied`,
      detail: "Try once more.",
      action: { label: "Try again", onPress: () => void copyText(text, label, say) },
    });
  return copied;
}
