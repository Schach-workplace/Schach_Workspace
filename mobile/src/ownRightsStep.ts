/**
 * The server counts every change of rights in the company. Saving or checking a guide always counts as one, because
 * its readers can change. The app cannot see from the number what changed, so it leaves the open page to be safe.
 * When the step is provably the one of this save, nothing was taken away from this person, and the page may stay.
 */
type OwnStep = { who: string; from: number; taken: Promise<boolean>; answeredAt?: number };
let step: OwnStep | null = null;

/** Only what raises the number each time. A project does so only when its team changes, so it is not here. */
const ALWAYS_COUNTED = /^\/knowledge(\/(?!answers$)[^/]+(\/review)?)?$/;

/** @param who company and person @param from the number before the save */
export function watchOwnStep<T>(who: string, path: string, from: number | undefined, sent: Promise<T>): Promise<T> {
  if (from === undefined || !ALWAYS_COUNTED.test(path)) return sent;
  const own: OwnStep = {
    who,
    from,
    taken: sent.then(
      () => {
        own.answeredAt = Date.now();
        return true;
      },
      () => {
        if (step === own) step = null;
        return false;
      },
    ),
  };
  step = own;
  return sent;
}

/**
 * True when the number went up by exactly one, and that one is the save of this person. The server can send the news
 * before it answers the save, so this waits for that answer. A save explains one step only.
 * @param readAt when the reading of the new number began
 */
export async function isOwnStep(who: string, before: number | undefined, now: number | undefined, readAt: number): Promise<boolean> {
  const own = step;
  if (!own || now === undefined) return false;
  if (own.who === who && before === own.from && now === before) {
    // Read after the answer and still the same number: the server had counted this save before
    if (own.answeredAt !== undefined && readAt > own.answeredAt) step = null;
    return false;
  }
  step = null;
  return own.who === who && before === own.from && now === before + 1 && (await own.taken);
}
