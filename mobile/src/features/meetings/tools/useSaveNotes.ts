// M9-T13.2: Save as file, for the notes and for the question before leaving.
import { useEffect, useRef, useState } from "react";
import { hasNotes, saveNotes, type NoteDraft } from "./noteDraft";

export function useSaveNotes(draft: NoteDraft) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shared, setShared] = useState(false);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  async function save() {
    if (!hasNotes(draft)) {
      setError("Write a note first.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      await saveNotes(draft, () => here.current);
      setShared(true);
    } catch {
      setError("The notes were not saved. Try again, or copy the text before you leave.");
    } finally {
      setBusy(false);
    }
  }
  return {
    busy,
    error,
    /** The share sheet of the phone was open. Nobody knows whether the file was kept. */
    shared,
    save,
    clearError: () => setError(""),
  };
}
