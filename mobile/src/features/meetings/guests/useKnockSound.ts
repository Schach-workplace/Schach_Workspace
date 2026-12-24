// M9-T14.1: a new request is heard and felt once. The iPhone only feels it: a second player would close the sound
// session of the call and with it the microphone (see callAudio.ts).
import { createAudioPlayer } from "expo-audio";
import { useCallback, useEffect, useEffectEvent, useRef } from "react";
import { Platform, Vibration } from "react-native";
import { ringToneFile } from "../../calls/engine/ringToneSound";

const BUZZ_MS = 200;
const TONE_MS = 1200;

/** @param keys the requests that wait now. `silent` holds those that make no sound, for example after Undo. */
export function useKnockSound(keys: readonly string[], silent: readonly string[]) {
  const heard = useRef(new Set<string>());
  const player = useRef<ReturnType<typeof createAudioPlayer> | null>(null);
  const alive = useRef(true);

  const quiet = useCallback(() => {
    player.current?.pause();
    player.current?.remove();
    player.current = null;
  }, []);
  const knock = useEffectEvent(async () => {
    const news = keys.filter((key) => !heard.current.has(key));
    news.forEach((key) => heard.current.add(key));
    if (!news.some((key) => !silent.includes(key))) return;
    Vibration.vibrate(BUZZ_MS);
    if (Platform.OS === "ios" || player.current) return;
    try {
      const uri = await ringToneFile("waiting");
      if (!alive.current || player.current) return;
      player.current = createAudioPlayer({ uri }, { keepAudioSessionActive: true });
      player.current.play();
      setTimeout(quiet, TONE_MS);
    } catch {
      // No sound: the card still says it
    }
  });

  const all = keys.join(" ");
  useEffect(() => {
    if (all) void knock();
  }, [all]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      quiet();
    };
  }, [quiet]);
}
