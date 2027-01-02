// M8-T06.3: the two sounds of a call, made on the phone, so the app needs no sound file.
// waiting: "tru tru", then 2 seconds of silence, as people in India know it from every phone.
// ringing: two short rings, then 2 seconds of silence.
import { File, Paths } from "expo-file-system";

export type RingSound = "waiting" | "ringing";

const RATE = 8000;
const FADE = 0.03; // seconds; without it every tone begins and ends with a click

/** purr: how often in a second the tone gets softer and louder again. It makes "tru" out of a plain tone. */
const SOUNDS: Record<RingSound, { seconds: number; loud: number; pitch: readonly number[]; purr?: number; on: readonly (readonly [number, number])[] }> = {
  waiting: { seconds: 3, loud: 0.4, pitch: [400], purr: 25, on: [[0, 0.4], [0.6, 1]] },
  ringing: { seconds: 3, loud: 0.45, pitch: [523, 659], on: [[0, 0.4], [0.6, 1]] },
};

/** A WAV file: one channel, 16 bit. */
export function ringToneBytes(sound: RingSound): Uint8Array {
  const { seconds, loud, pitch, purr = 0, on } = SOUNDS[sound];
  const samples = seconds * RATE;
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const word = (at: number, letters: string) => [...letters].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)));
  word(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  word(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  word(36, "data");
  view.setUint32(40, samples * 2, true);
  for (let index = 0; index < samples; index++) {
    const time = index / RATE;
    const part = on.find(([from, to]) => time >= from && time < to);
    if (!part) continue;
    const edge = Math.min(1, (time - part[0]) / FADE, (part[1] - time) / FADE);
    const beat = (1 + Math.cos(2 * Math.PI * purr * time)) / 2;
    const wave = (beat * pitch.reduce((sum, hertz) => sum + Math.sin(2 * Math.PI * hertz * time), 0)) / pitch.length;
    view.setInt16(44 + index * 2, Math.round(wave * edge * loud * 32767), true);
  }
  return bytes;
}

const files = new Map<RingSound, Promise<string>>();

/** The address of the sound on this phone. Written once while the app runs. */
export function ringToneFile(sound: RingSound): Promise<string> {
  const known = files.get(sound);
  if (known) return known;
  const made = (async () => {
    const file = new File(Paths.cache, `call-${sound}.wav`);
    file.create({ overwrite: true });
    await file.write(ringToneBytes(sound));
    return file.uri;
  })();
  files.set(sound, made);
  made.catch(() => files.delete(sound));
  return made;
}
