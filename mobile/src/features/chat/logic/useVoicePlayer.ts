// M7-T06 (T041): plays one voice note. Use it in a part that exists only while its note is the chosen one:
// it starts at once, and it is silent when the part goes away or when a call takes the sound.
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { useEffect, useMemo, useRef, useState } from "react";
import { stopForCall } from "../../../callAudio";

export interface VoicePlayerOptions {
  uri: string;
  token: string;
  /** Seconds that the phone worked out before, until the player knows them. */
  decodedLength?: number;
}

export function useVoicePlayer({ uri, token, decodedLength }: VoicePlayerOptions) {
  const source = useMemo(() => ({ uri, headers: { Authorization: "Bearer " + token } }), [uri, token]);
  const player = useAudioPlayer(source, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(false);
  const fail = () => {
    if (mounted.current) setFailed(true);
  };

  useEffect(() => {
    mounted.current = true;
    // Paused before the call's session starts (see callAudio.ts).
    const done = stopForCall(() => {
      mounted.current = false;
      player.pause();
      return true;
    });
    void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true })
      .then(() => {
        if (mounted.current) player.play();
      })
      .catch(() => {
        if (mounted.current) setFailed(true);
      });
    return () => {
      mounted.current = false;
      done();
    };
  }, [player]);

  const length = Number.isFinite(status.duration) && status.duration > 0 ? status.duration : decodedLength;
  const atEnd = status.didJustFinish || (!!length && status.currentTime >= length - 0.05);

  return {
    length,
    position: status.currentTime,
    playing: status.playing,
    loading: !status.isLoaded && !status.didJustFinish,
    failed: failed || ("error" in status && !!status.error),
    /** Pause, go on, or from the start again when it is finished. */
    toggle() {
      if (status.playing) player.pause();
      else if (!atEnd) player.play();
      else
        void player
          .seekTo(0)
          .then(() => {
            if (mounted.current) player.play();
          })
          .catch(fail);
    },
    /** Left out until the length is known. */
    seek: status.isLoaded && length ? (seconds: number) => void player.seekTo(seconds).catch(fail) : undefined,
  };
}
