// A question of the phone ("Allow Workplace to record audio?") lies over the app, and the phone then reports the app as
// not active. The person has not left it: the page and its requests must stay, or the action that asked is lost.
let asking = 0;
const ended = new Set<() => void>();

/** True while a permission question of the phone is on the screen. */
export const isSystemAsking = () => asking > 0;

/** Tells when the last open question was answered. The person can have left the app in the meantime. */
export function onSystemAnswer(listener: () => void): () => void {
  ended.add(listener);
  return () => void ended.delete(listener);
}

/** Only for permission questions. Pickers, the camera and the share page are other apps: there the app has really been left. */
export async function askSystem<T>(question: () => Promise<T>): Promise<T> {
  asking += 1;
  try {
    return await question();
  } finally {
    asking -= 1;
    if (asking === 0) for (const listener of [...ended]) listener();
  }
}
