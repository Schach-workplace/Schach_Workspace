// M7-T09.3: Open and Save of the photo page and the file page, with the message card that tells the result.
import { useEffect, useRef, useState } from "react";
import type { AppMessage } from "../../shell/messages";
import { closeOpened, FileGone, openOnPhone, saveToPhone, type PhoneFile } from "./phoneFile";
import { tellResult, useSaveResult } from "./saveResult";

/** @param chat see chatKey. @param onGone the server does not have the file any more. */
export function useFileActions(chat: string, onGone: (path: string) => void) {
  useSaveResult(chat);
  const [busy, setBusy] = useState<"open" | "save" | null>(null);
  const working = useRef(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      closeOpened();
    };
  }, []);

  async function run(what: "open" | "save", file: PhoneFile, title: string, work: () => Promise<AppMessage | null>) {
    if (working.current) return;
    working.current = true;
    setBusy(what);
    try {
      const message = await work();
      if (message) tellResult(chat, message);
    } catch (error) {
      if (error instanceof FileGone) {
        onGone(file.path);
        tellResult(chat, { kind: "missing", title: "File is no longer available" });
      } else if (what === "save" || here.current)
        tellResult(chat, {
          kind: "failed",
          title,
          detail: "Check your connection, then try again.",
          action: { label: "Try again", onPress: () => void run(what, file, title, work) },
        });
    } finally {
      working.current = false;
      setBusy(null);
    }
  }

  return {
    opening: busy === "open",
    saving: busy === "save",
    open: (file: PhoneFile) =>
      run("open", file, "The file did not open", async () =>
        (await openOnPhone(file, () => here.current))
          ? null
          : {
              kind: "missing",
              title: "No app on this phone opens this file",
              detail: "Save the file, or open it on a computer.",
            },
      ),
    save: (file: PhoneFile) =>
      run("save", file, "Not saved", async () =>
        (await saveToPhone(file)) ? { kind: "done", title: "Saved", detail: file.name } : null,
      ),
  };
}
