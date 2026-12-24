// M11-T29, M11-T30: what a form about a guide or a plan does with an answer that is not yes.
type Answer = { status?: unknown; code?: unknown } | null;

/**
 * Refused because of the words in the form. That proves that nothing was saved, so the same request must not go out
 * again: the form opens with its text, and the next try has its own key.
 */
export const refusedForWords = (error: unknown) => [400, 422].includes(Number((error as Answer)?.status));

/** @param thing "guide" or "plan" */
export function notSavedWords(error: unknown, thing: string): string {
  if ((error as Answer)?.code === "version_conflict")
    return `Somebody changed this ${thing} after you began. Your text is kept. The newest version is loading.`;
  return (error instanceof Error && error.message.trim()) || `The ${thing} was not saved. Try again.`;
}

export type FormProblem<Field extends string> = {
  field: Field;
  note: string; // on the strip: "Title is missing"
  text: string; // under the field: "Give the guide a title."
};
