// M8-T04.4: the one line of waiting notices of a call. CallNotice shows them: the newest first, one at a time,
// 5 seconds each. What `stays` is there until it is solved.
import { useState } from "react";
import type { CallNoticeData } from "../../../ui/CallNotice";
import { icons } from "../../../ui/icons";

export type CallNoticesInput = {
  /** Who the call is with, by first name. In a group: "The others". */
  other: string;
  video: boolean;
  microphoneOn: boolean;
  /** false: this person only listens, or may not speak. */
  maySpeak?: boolean;
  cameraOn: boolean;
  /** The camera has no permission on this phone. */
  cameraBlocked?: boolean;
  onMicrophone: () => void;
  onCamera: () => void;
  onSettings: () => void;
  /** The connection is lost and comes back. */
  reconnecting: boolean;
  /** Video, one to one: the microphone of the other person is off. In a voice call the page itself says it. */
  otherMuted?: boolean;
  /** Left out: this server cannot ask. */
  onAskUnmute?: () => void;
  /** First name of the person who presents. */
  presenter?: string;
  /** First name of the person who asks for my microphone. */
  askedBy?: string;
  /** When: every new question is told again. */
  askedAt?: string;
  /** Somebody else made this a video call. The whole sentence, in the place of "Your camera is off". */
  videoIsNew?: string;
  /** What happened on this phone: a phone call, a headset, a weak link, a stopped share. Whole sentences. */
  told?: readonly string[];
  /** What does not work. It stays until it works again. */
  problems?: readonly string[];
};

const compact = (words: readonly string[] | undefined) => [...new Set((words ?? []).filter(Boolean))];

/** What is true now. The later in this list, the more important when two things begin together. */
export function callNotices(input: CallNoticesInput): CallNoticeData[] {
  const { other, video, microphoneOn, maySpeak = true, cameraOn, onMicrophone, onCamera } = input;
  const notices: (CallNoticeData | false | undefined | "")[] = [
    ...compact(input.told).map((text) => ({ id: `told:${text}`, icon: icons.info, text })),
    input.presenter && { id: "presents", icon: icons.present, text: `${input.presenter} is presenting.` },
    video &&
      !cameraOn &&
      (input.cameraBlocked
        ? {
            id: "camera-blocked",
            icon: icons.cameraOff,
            text: "Your camera is blocked",
            action: { label: "Open Settings", onPress: input.onSettings },
          }
        : {
            id: input.videoIsNew ? "video-is-new" : "camera-off",
            icon: input.videoIsNew ? icons.cameraOn : icons.cameraOff,
            text: input.videoIsNew || `Your camera is off. ${other} sees your initials.`,
            action: { label: "Turn on", onPress: onCamera },
          }),
    video &&
      input.otherMuted && {
        id: "other-muted",
        icon: icons.micOff,
        text: `${other}’s microphone is off.`,
        action: input.onAskUnmute && { label: "Ask", onPress: input.onAskUnmute },
      },
    maySpeak &&
      !microphoneOn && {
        id: "mic-off",
        icon: icons.micOff,
        text: `Your microphone is off. ${other} cannot hear you.`,
        action: { label: "Turn on", onPress: onMicrophone },
      },
    maySpeak &&
      !microphoneOn &&
      input.askedBy && {
        id: `asked:${input.askedAt ?? ""}`,
        icon: icons.micOff,
        text: `${input.askedBy} asks you to turn on your microphone.`,
        action: { label: "Turn on", onPress: onMicrophone },
      },
    ...compact(input.problems).map((text) => ({ id: `problem:${text}`, icon: icons.missing, text, stays: true })),
    input.reconnecting && {
      id: "weak-network",
      icon: icons.offline,
      text: "Weak network. Connecting again…",
      stays: true,
      busy: true,
    },
  ];
  return notices.filter((notice): notice is CallNoticeData => !!notice);
}

/** For <CallNotice notices={…} />: everything that is true now, what began last at the end. */
export function useCallNotices(input: CallNoticesInput): CallNoticeData[] {
  const now = callNotices(input);
  const [order, setOrder] = useState<readonly string[]>(() => now.map(({ id }) => id));
  const known = order.filter((id) => now.some((notice) => notice.id === id));
  const next = [...known, ...now.filter(({ id }) => !order.includes(id)).map(({ id }) => id)];
  if (next.length !== order.length || next.some((id, index) => id !== order[index])) setOrder(next);
  return next.map((id) => now.find((notice) => notice.id === id)).filter((notice): notice is CallNoticeData => !!notice);
}
