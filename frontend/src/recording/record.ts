import { RoomEvent, type Room } from 'livekit-client';

/** The words that the recorder waits for in the console of the page (LiveKit Egress). */
export const START = 'START_RECORDING';
export const END = 'END_RECORDING';

const LONGEST_WAIT = 5_000;

/** Every picture on the page has its first frame. */
export const picturesReady = (root: ParentNode) => [...root.querySelectorAll('video')].every((video) => video.readyState >= 2);

/**
 * Joins the call and tells the recorder when to begin and to end. It begins when the cameras show something, so that
 * a recording does not start with black places, and after five seconds in any case.
 */
export async function record(room: Room, address: string, token: string, root: ParentNode, say: (word: string) => void = console.log) {
  room.once(RoomEvent.Disconnected, () => say(END));
  await room.connect(address, token);
  const until = Date.now() + LONGEST_WAIT;
  do await new Promise((done) => setTimeout(done, 250));
  while (!picturesReady(root) && Date.now() < until);
  say(START);
}
