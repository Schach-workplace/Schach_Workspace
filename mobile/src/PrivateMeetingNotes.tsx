import { useEffect, useRef, useState } from "react";
import { Text, TextInput } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";

export function createNoteDraft() {
  let text = "";
  return {
    read: () => text,
    write: (value: string) => {
      text = value;
    },
  };
}
export type NoteDraft = ReturnType<typeof createNoteDraft>;

export default function PrivateMeetingNotes({ draft, onClose }: { draft: NoteDraft; onClose: () => void }) {
  const [text, setText] = useState(draft.read);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function exportNotes() {
    if (!text.trim() || busy) return;
    setError("");
    setBusy(true);
    try {
      const { shareDocument } = await import("./shareDocument");
      if (!active.current) return;
      await shareDocument("meeting-notes.txt", text, () => active.current, {
        mimeType: "text/plain",
        UTI: "public.plain-text",
        dialogTitle: "Export private notes",
      });
    } catch {
      setError("Notes could not be exported. Select the text to copy it before leaving.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title="Private notes" onClose={onClose} busy={busy}>
      <Text style={ui.subtitle}>
        Only you can see these notes. They disappear when you leave. Export a copy to keep them.
      </Text>
      <Text style={ui.title}>Your notes</Text>
      <TextInput
        accessibilityLabel="Your notes"
        multiline
        textAlignVertical="top"
        value={text}
        style={[ui.input, { minHeight: 160 }]}
        editable={!busy}
        onChangeText={(value) => {
          draft.write(value);
          setText(value);
        }}
      />
      {!!error && (
        <Text accessibilityRole="alert" style={ui.error}>
          {error}
        </Text>
      )}
      <Action title="Export private notes" disabled={busy || !text.trim()} onPress={() => void exportNotes()} />
    </Sheet>
  );
}
