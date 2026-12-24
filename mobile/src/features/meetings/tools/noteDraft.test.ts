// M9-T13.1: the notes are only in memory and leave the phone only as a file that the person saves.
import { beforeEach, expect, it, vi } from "vitest";
import { createNoteDraft, hasNotes, saveNotes } from "./noteDraft";

const env = vi.hoisted(() => ({ share: vi.fn() }));
vi.mock("../../../shareDocument", () => ({ shareDocument: env.share }));
beforeEach(() => env.share.mockReset());

it("keeps the text of one meeting apart from another", () => {
  const first = createNoteDraft();
  const second = createNoteDraft();
  first.write("Call the supplier");
  expect(first.read()).toBe("Call the supplier");
  expect(second.read()).toBe("");
  expect([hasNotes(first), hasNotes(second)]).toEqual([true, false]);
  first.write("  \n");
  expect(hasNotes(first)).toBe(false);
});

it("gives the text to the phone as a file, and only while the page is open", async () => {
  const draft = createNoteDraft();
  draft.write("Call the supplier");
  const open = () => true;
  await saveNotes(draft, open);
  expect(env.share).toHaveBeenCalledWith(
    "meeting-notes.txt", "Call the supplier", open, expect.objectContaining({ mimeType: "text/plain" }),
  );
  await saveNotes(draft, () => false);
  expect(env.share).toHaveBeenCalledOnce();
});
