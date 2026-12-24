// M9-T09.2: the test before joining: a tone, then the level of the microphone. The microphone runs only during
// the test that the person starts, and never when the call takes over. What it records is deleted at once.
// The camera picture is a CameraView on the page: it goes away together with the check of the devices.
import {
  createAudioPlayer,
  getRecordingPermissionsAsync,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { File } from "expo-file-system";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { callHoldsAudio, stopForCall } from "../../../callAudio";
import { ringToneFile } from "../../calls/engine/ringToneSound";

/** The tone is one second long. */
export const TONE_MS = 1200;
export const LISTEN_MS = 15_000;
const LEVEL_EVERY_MS = 100;

/** From here on it is a voice, not the noise of a quiet room. The same value as in ui/MicLevel. */
const HEARD = 0.08;
const QUIET_ROOM_DB = -40;

/** The measured decibels (0 is the loudest) as 0 to 1. */
export const levelOf = (decibels: number | undefined) =>
  decibels === undefined || !Number.isFinite(decibels) ? 0 : Math.min(Math.max(1 - decibels / QUIET_ROOM_DB, 0), 1);

async function throwAway(recorder: ReturnType<typeof useAudioRecorder>) {
  try {
    await recorder.stop();
    if (!recorder.uri) return;
    const file = new File(recorder.uri);
    if (file.exists) file.delete();
  } catch {
    // The recorder was not ready yet, or the phone closed it together with the page
  }
}

export type TestStep = "off" | "sound" | "listening";

export interface DevicePreviewOptions {
  /** The microphone is on for the meeting. Without it the test is only the tone. */
  microphone: boolean;
  /** The person holds the phone to the ear. */
  earpiece: boolean;
}

export function useDevicePreview({ microphone, earpiece }: DevicePreviewOptions) {
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const [step, setStep] = useState<TestStep>("off");
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState(false);
  const [problem, setProblem] = useState("");
  // A newer number ends the test that runs
  const test = useRef(0);
  const player = useRef<ReturnType<typeof createAudioPlayer> | null>(null);
  const recording = useRef(false);
  const alive = useRef(true);

  const removePlayer = useCallback(() => {
    player.current?.pause();
    player.current?.remove();
    player.current = null;
  }, []);

  /** Ends the test and gives everything back. True when something was in use. */
  const release = useCallback(async () => {
    test.current += 1;
    const used = !!player.current || recording.current;
    removePlayer();
    if (alive.current) {
      setStep("off");
      setLevel(0);
    }
    if (recording.current) {
      recording.current = false;
      await throwAway(recorder);
    }
    return used;
  }, [recorder, removePlayer]);

  useEffect(() => {
    alive.current = true;
    const forget = stopForCall(release);
    const app = AppState.addEventListener("change", (state) => {
      if (state === "background") void release();
    });
    return () => {
      alive.current = false;
      forget();
      app.remove();
      void release();
    };
  }, [release]);

  useEffect(() => {
    if (step !== "listening") return;
    let voice = false;
    const measure = setInterval(() => {
      const now = levelOf(recorder.getStatus().metering);
      setLevel(now);
      if (now < HEARD) return;
      voice = true;
      setHeard(true);
    }, LEVEL_EVERY_MS);
    const end = setTimeout(() => {
      if (!voice) setProblem("We did not hear you. Speak closer to the phone and test again.");
      void release();
    }, LISTEN_MS);
    return () => {
      clearInterval(measure);
      clearTimeout(end);
    };
  }, [step, recorder, release]);

  const start = async () => {
    setProblem("");
    setHeard(false);
    if (callHoldsAudio()) {
      setProblem("You can test the sound after your call.");
      return;
    }
    await release();
    const mine = test.current;
    const mayGoOn = () => alive.current && test.current === mine && !callHoldsAudio();
    setStep("sound");
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, shouldRouteThroughEarpiece: earpiece });
      const uri = await ringToneFile("waiting");
      if (!mayGoOn()) return;
      player.current = createAudioPlayer({ uri }, { keepAudioSessionActive: true });
      player.current.play();
      await new Promise((resolve) => setTimeout(resolve, TONE_MS));
      if (!mayGoOn()) return;
      removePlayer();
      const allowed = microphone && (await getRecordingPermissionsAsync()).granted;
      if (!mayGoOn()) return;
      if (!allowed) {
        setStep("off");
        return;
      }
      recording.current = true;
      await recorder.prepareToRecordAsync();
      if (!mayGoOn()) {
        await throwAway(recorder);
        return;
      }
      recorder.record();
      setStep("listening");
    } catch {
      if (!mayGoOn()) return;
      await release();
      if (alive.current) setProblem("The test did not start. Try again.");
    }
  };

  return {
    step,
    /** 0 to 1, measured. */
    level,
    /** A voice was really heard in the last test. */
    heard,
    problem,
    start: () => void start(),
    /** Ends the test. The call waits for it before it takes the sound. */
    release,
  };
}
