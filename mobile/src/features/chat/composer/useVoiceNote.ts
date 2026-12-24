// M7-T05.5: one voice note from the microphone to the chat: record, pause, delete, send. A finished note stays
// on the phone until it is sent or deleted, also when a call ended the recording or the page was closed.
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { AttachmentTransfer } from "../../../../../shared/communication/media";
import { CALL_AUDIO_PLAY, CALL_AUDIO_RECORD } from "../../../callAudio";
import { captureOwner, chatCaptureScope } from "../../../capture";
import { useMessage } from "../../../ui/Message";
import { splitSentence } from "../../shell/messages";
import { useChatUpload } from "../logic/useChatUpload";
import { MICROPHONE_DENIED, RECORDING_STOPPED_BY_CALL, useVoiceRecorder } from "../logic/useVoiceRecorder";

/** The name tells a recorded note from an audio file that was chosen. */
const VOICE_NOTE = "Voice note.m4a";
/** Not a fault, only good to know. */
const GOOD_TO_KNOW: readonly string[] = [CALL_AUDIO_PLAY, CALL_AUDIO_RECORD, RECORDING_STOPPED_BY_CALL];

export interface VoiceNoteOptions {
  company: string;
  conversation: string;
  onSent: () => Promise<void>;
  onTransfer?: (value: AttachmentTransfer | null) => void;
}

export function useVoiceNote({ company, conversation, onSent, onTransfer }: VoiceNoteOptions) {
  const say = useMessage();
  const upload = useChatUpload({ company, conversation, onSent, onTransfer });
  const note = upload.file && upload.name === VOICE_NOTE ? upload.file : null;
  const starting = useRef(false);
  /** Send was pressed while the note was still recorded. */
  const sendNext = useRef(false);
  const [micOffSeen, setMicOffSeen] = useState(false);

  async function mayUseFiles() {
    const may = await upload.canScan();
    if (!may)
      say({
        kind: "info",
        title: "Voice notes do not work now",
        detail: "The server cannot check files at the moment. Try again later.",
      });
    return may;
  }
  const recorder = useVoiceRecorder({
    previewUri: note?.uri ?? null,
    admit: mayUseFiles,
    onRecorded: (file) => {
      upload.keep(file, VOICE_NOTE, "audio/mp4");
      // The note has its own bar. No page has to open for it, as for a photo
      captureOwner(chatCaptureScope(company, conversation)).dismissPreview();
    },
    onProblem: (problem) => {
      if (!problem) return;
      if (problem !== RECORDING_STOPPED_BY_CALL) sendNext.current = false;
      if (problem === MICROPHONE_DENIED) return; // the card with Open Settings says it
      if (GOOD_TO_KNOW.includes(problem)) say({ kind: "info", ...splitSentence(problem) });
      else say({ kind: "failed", title: "The voice note did not work", detail: problem });
    },
  });
  const recording = recorder.recording;

  async function sendNote() {
    if (!note?.exists) return;
    recorder.pausePreview();
    await upload.send();
  }
  // The card "not sent" stays while things change. Its button must use the note of now
  const latest = useRef(sendNote);
  useLayoutEffect(() => {
    latest.current = sendNote;
  });

  const noteUri = note?.uri;
  const sendRecorded = useEffectEvent(() => {
    if (!sendNext.current) return;
    sendNext.current = false;
    void sendNote();
  });
  useEffect(() => {
    if (noteUri) sendRecorded();
  }, [noteUri]);

  const tellNotSent = useEffectEvent((detail: string) =>
    say({
      kind: "failed",
      title: "Voice note not sent",
      detail,
      action: { label: "Try again", onPress: () => void latest.current() },
    }),
  );
  const { error } = upload;
  useEffect(() => {
    if (error) tellNotSent(error);
  }, [error]);

  return {
    /** A note is recorded, or a finished one waits here. */
    active: recording || !!note,
    recording,
    paused: recorder.paused,
    /** For useAudioRecorderState and useAudioPlayerStatus. */
    recorder: recorder.recorder,
    player: recorder.player,
    start: () => {
      if (starting.current) return;
      if (upload.file) {
        say({ kind: "missing", title: "Send or remove the chosen file first" });
        return;
      }
      starting.current = true;
      sendNext.current = false;
      setMicOffSeen(false);
      upload.setError("");
      void recorder.toggle().finally(() => {
        starting.current = false;
      });
    },
    pause: recorder.pause,
    goOn: () => void recorder.goOn(),
    play: recorder.playPreview,
    stopPlaying: recorder.pausePreview,
    /** Deletes the note, also while it is recorded. */
    remove: () => {
      if (recording) {
        void recorder.discard();
        return;
      }
      recorder.pausePreview();
      upload.setError("");
      upload.discard();
    },
    send: () => {
      if (!recording) {
        void mayUseFiles().then((may) => (may ? latest.current() : undefined));
        return;
      }
      if (sendNext.current) return;
      sendNext.current = true;
      void recorder.toggle();
    },
    busy: upload.busy,
    percent: upload.percent,
    /** The upload goes on by itself when the connection is back. */
    waiting: upload.waiting,
    canCancel: upload.canCancel,
    cancel: upload.cancel,
    /** The last try had no clear answer: the note may be in the chat. */
    maybeSent: !!error,
    /** The phone does not allow the microphone, and the person has not closed the card. */
    micOff: recorder.denied && !micOffSeen,
    closeMicOff: () => setMicOffSeen(true),
  };
}

export type VoiceNote = ReturnType<typeof useVoiceNote>;
