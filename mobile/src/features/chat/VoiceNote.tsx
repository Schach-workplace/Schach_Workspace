import { useState } from "react";
import { chatMediaPath, type MessageRecording } from "../../../../shared/communication/media";
import { CALL_AUDIO_PLAY, callHoldsAudio, useCallHoldsAudio } from "../../callAudio";
import { client } from "../../client";
import { useMessage } from "../../ui/Message";
import { splitSentence } from "../shell/messages";
import { useVoicePlayer, type VoicePlayerOptions } from "./logic/useVoicePlayer";
import type { BubbleFrameProps } from "./parts/Bubble";
import { VoiceBubble } from "./parts/VoiceBubble";
import { useVoiceWaveform } from "./parts/VoiceWaveforms";

export type VoiceNoteProps = BubbleFrameProps & {
  company: string;
  conversation: string;
  recording: MessageRecording;
  active: boolean; // only one note of the chat plays
  onPlay: () => void; // makes this note the active one
};

// A voice note of a message. A call owns the sound of the phone: a note it stopped waits until the person
// plays it again, it does not start by itself when the call ends (T041)
export function VoiceNote({ company, conversation, recording, active, onPlay, ...bubble }: VoiceNoteProps) {
  const say = useMessage();
  const { token } = client;
  const uri = client.endpoint + "/api" + chatMediaPath(company, conversation, recording.id, "preview");
  const decodedLength = useVoiceWaveform(uri, token, recording.size)?.duration;
  const inCall = useCallHoldsAudio();
  const [stopped, setStopped] = useState(false);
  const [attempt, setAttempt] = useState(0);
  if (active && inCall && !stopped) setStopped(true);

  if (active && !inCall && !stopped)
    return (
      <Playing
        key={attempt}
        {...bubble}
        uri={uri}
        token={token}
        decodedLength={decodedLength}
        onAgain={() => setAttempt((n) => n + 1)}
      />
    );
  return (
    <VoiceBubble
      {...bubble}
      length={decodedLength}
      onToggle={() => {
        if (callHoldsAudio()) {
          say({ kind: "info", ...splitSentence(CALL_AUDIO_PLAY) });
          return;
        }
        setStopped(false);
        onPlay();
      }}
    />
  );
}

type PlayingProps = BubbleFrameProps & VoicePlayerOptions & { onAgain: () => void };

function Playing({ uri, token, decodedLength, onAgain, ...bubble }: PlayingProps) {
  const { toggle, seek, ...now } = useVoicePlayer({ uri, token, decodedLength });
  return <VoiceBubble {...bubble} {...now} onToggle={now.failed ? onAgain : toggle} onSeek={seek} />;
}
