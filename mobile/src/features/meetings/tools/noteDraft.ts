// M9-T13.1: private notes of a meeting. They are only in the memory of the phone and never go to the server.
// The page that holds the call makes one draft for each person and meeting date and empties it at the end.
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

/** Then leaving asks first (LeaveWithNotesSheet). */
export const hasNotes = (draft: NoteDraft) => !!draft.read().trim();

/** Opens the share sheet of the phone with the notes as a text file. Throws when that does not work. */
export async function saveNotes(draft: NoteDraft, current: () => boolean) {
  // Loaded only when it is needed: a call must start without the modules for files and sharing
  const { shareDocument } = await import("../../../shareDocument");
  if (!current()) return;
  await shareDocument("meeting-notes.txt", draft.read(), current, {
    mimeType: "text/plain",
    UTI: "public.plain-text",
    dialogTitle: "Save my notes",
  });
}
