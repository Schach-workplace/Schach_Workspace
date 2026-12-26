// M7-T02.2: records a voice note and plays it before it is sent. A call takes the audio of the phone
// (callAudio.ts): a recording in progress, also a paused one, ends and the note is kept.
// G-CHAT-B13: pause and go on, always in one file. The old view has no button for it.
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioRecorder,
} from "expo-audio";
import { File } from "expo-file-system";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState } from "react-native";
import { CALL_AUDIO_PLAY, CALL_AUDIO_RECORD, callHoldsAudio, stopForCall } from "../../../callAudio";
import { client } from "../../../client";
import { askSystem, isSystemAsking } from "../../shell/systemQuestion";

/** Told together with `denied`: the new page shows a card for the settings instead. */
export const MICROPHONE_DENIED = "Microphone access is disabled.";
export const RECORDING_STOPPED_BY_CALL = "The call stopped your recording. The voice note is kept.";

export interface VoiceRecorderOptions {
  /** The kept note that can be played, or null. */
  previewUri: string | null;
  /** False: nothing is recorded, because files cannot be checked now. */
  admit: () => Promise<boolean>;
  /** The finished note. It throws when the note cannot be kept. */
  onRecorded: (file: File) => void;
  /** Why nothing was recorded or played; "" takes the last reason away. */
  onProblem: (message: string) => void;
}

async function throwAway(recorder: ReturnType<typeof useAudioRecorder>) {
  await recorder.stop();
  if (!recorder.uri) return;
  const file = new File(recorder.uri);
  if (file.exists) file.delete();
}
function requireAudio() {
  if (callHoldsAudio()) throw new Error(CALL_AUDIO_RECORD);
}

export function useVoiceRecorder({ previewUri, admit, onRecorded, onProblem }: VoiceRecorderOptions) {
  // The level of the sound moves the bars while a note is recorded.
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const player = useAudioPlayer(previewUri);
  const [state, setState] = useState<"off" | "recording" | "paused">("off");
  const [denied, setDenied] = useState(false);
  // The recorder itself says "not recording" while it is paused.
  const paused = useRef(false);
  const alive = useRef(true);
  const startGeneration = useRef(client.generation);
  function current() {
    if (!alive.current || startGeneration.current !== client.generation)
      throw new Error("Company or conversation changed.");
  }

  async function keep() {
    await recorder.stop();
    paused.current = false;
    current();
    setState("off");
    if (recorder.uri) onRecorded(new File(recorder.uri));
  }
  async function start() {
    onProblem("");
    setDenied(false);
    requireAudio();
    if (!(await admit())) return;
    const permission = await askSystem(() => AudioModule.requestRecordingPermissionsAsync());
    current();
    if (!permission.granted) {
      setDenied(true);
      throw new Error(MICROPHONE_DENIED);
    }
    // A call may have started during the permission question.
    requireAudio();
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    current();
    await recorder.prepareToRecordAsync();
    current();
    requireAudio();
    recorder.record();
    setState("recording");
  }
  async function goOn() {
    if (!paused.current) return;
    onProblem("");
    requireAudio();
    // A note that was played meanwhile has changed the mode.
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    current();
    requireAudio();
    if (!paused.current) return;
    recorder.record();
    paused.current = false;
    setState("recording");
  }
  const told = (action: () => Promise<void>) =>
    action().catch((e: Error) => {
      // Nobody waits for the note of a page that is closed.
      if (alive.current) onProblem(e.message);
    });

  // The phone gives no sound to an app that is not on the screen, and nobody expects to be recorded there. The note waits.
  const waitForReturn = useEffectEvent(() => {
    if (isSystemAsking() || !recorder.isRecording) return;
    recorder.pause();
    paused.current = true;
    setState("paused");
  });
  useEffect(() => {
    const app = AppState.addEventListener("change", (now) => {
      if (now === "background") waitForReturn();
    });
    return () => app.remove();
  }, []);
  // T041: a call takes the audio. A recording in progress ends and is kept.
  const stopAudio = useEffectEvent(async () => {
    if (recorder.isRecording || paused.current) {
      await keep();
      if (alive.current) onProblem(RECORDING_STOPPED_BY_CALL);
      return true;
    }
    if (!player.playing) return false;
    player.pause();
    return true;
  });
  useEffect(() => stopForCall(() => stopAudio()), []);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (recorder.isRecording || paused.current) {
        paused.current = false;
        void throwAway(recorder);
      }
    };
  }, [recorder]);

  return {
    /** A note is in progress, also while it is paused. */
    recording: state !== "off",
    paused: state === "paused",
    /** The phone does not allow the microphone. */
    denied,
    /** For the time and the wave: useAudioRecorderState(recorder). */
    recorder,
    /** Plays the kept note. For the place and the length: useAudioPlayerStatus(player). */
    player,
    /** Starts a note, or ends and keeps the one in progress. */
    toggle: () => told(state === "off" ? start : keep),
    pause: () => {
      if (!recorder.isRecording) return;
      recorder.pause();
      paused.current = true;
      setState("paused");
    },
    goOn: () => told(goOn),
    /** Ends the note in progress and deletes it. */
    discard: () =>
      told(async () => {
        await throwAway(recorder);
        paused.current = false;
        if (alive.current) setState("off");
      }),
    playPreview: () => {
      onProblem(callHoldsAudio() ? CALL_AUDIO_PLAY : "");
      if (callHoldsAudio()) return;
      // A note that was heard to its end starts again.
      if (player.duration > 0 && player.currentTime >= player.duration) void player.seekTo(0);
      player.play();
    },
    pausePreview: () => player.pause(),
  };
}
