// M9-T10.2: the one line of notices of a meeting. CallNotice shows them one at a time, the last of the list first,
// five seconds each. A notice that `stays` never makes room for another, so at most one may stay: the most important.
// It waits at the beginning of the list, and all others are shown before it. So none is lost.
import { LISTENER_TEXT } from "../../../../../shared/communication/callPermissions";
import type { ModerationMe } from "../../../../../shared/communication/meetingModeration";
import type { CallNoticeData } from "../../../ui/CallNotice";
import { icons } from "../../../ui/icons";
import { firstName } from "../../calls/parts/callTime";
import { peopleCount } from "./meetingPeople";

export type MeetingNoticesInput = {
  /** What happened, whole sentences. */
  told?: readonly string[];
  /** Raised hands of the others. A hand that goes up again has another ID. */
  hands?: readonly { id: string; name: string }[];
  recording?: boolean;
  /** My own rights. */
  me?: Pick<ModerationMe, "audioMuted" | "canUnmute" | "unmuteRequested" | "videoStopped" | "shareStopped" | "canClaimHost" | "listener"> | null;
  onMicrophone: () => void;
  onCamera: () => void;
  /** The IDs of the people who wait, the newest last. Empty for people who cannot let them in. */
  waiting?: readonly string[];
  onWaiting: () => void;
  hostGone?: boolean;
  onTakeOver: () => void;
  /** What does not work. */
  problems?: readonly string[];
  reconnecting?: boolean;
};

const unique = (words: readonly string[] | undefined) => [...new Set((words ?? []).filter(Boolean))];

/** What is true now, from the least to the most important. */
function allNotices(input: MeetingNoticesInput): CallNoticeData[] {
  const { me, waiting = [] } = input;
  const notices: (CallNoticeData | false | null | undefined)[] = [
    ...unique(input.told).map((text) => ({ id: `told:${text}`, icon: icons.info, text })),
    ...(input.hands ?? []).map(({ id, name }) => ({
      id: `hand:${id}`,
      icon: icons.raiseHand,
      text: `${firstName(name)} raised a hand`,
    })),
    input.recording && { id: "recording", icon: icons.record, text: "This call is being recorded" },
    me?.listener && { id: "listener", icon: icons.sound, text: LISTENER_TEXT },
    me?.shareStopped && !me.listener && { id: "share-stopped", icon: icons.stopPresenting, text: "The host does not let you present now" },
    me?.videoStopped && !me.listener && {
      id: "camera-stopped",
      icon: icons.cameraOff,
      text: "The host stopped your camera",
      action: { label: "Turn on", onPress: input.onCamera },
    },
    me?.audioMuted &&
      !me.listener &&
      (me.canUnmute
        ? {
            id: me.unmuteRequested ? "asked" : "muted",
            icon: icons.micOff,
            text: me.unmuteRequested ? "The host asks you to turn on your microphone" : "The host muted you",
            action: { label: "Turn on", onPress: input.onMicrophone },
          }
        : { id: "muted-locked", icon: icons.micOff, text: "The host keeps microphones off" }),
    waiting.length > 0 && {
      // A new person is told again
      id: `waiting:${waiting[waiting.length - 1]}`,
      icon: icons.people,
      text: `${peopleCount(waiting.length)} ${waiting.length === 1 ? "is" : "are"} waiting to join`,
      action: { label: "See", onPress: input.onWaiting },
    },
    ...unique(input.problems).map((text) => ({ id: `problem:${text}`, icon: icons.missing, text, stays: true })),
    input.hostGone && {
      id: "host-gone",
      icon: icons.reviewer,
      text: "The host is gone",
      action: me?.canClaimHost ? { label: "Take over", onPress: input.onTakeOver } : undefined,
      stays: true,
    },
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

/** For <CallNotice notices={…} />. */
export function meetingNotices(input: MeetingNoticesInput): CallNoticeData[] {
  const all = allNotices(input);
  const last = all.filter(({ stays }) => stays).at(-1);
  if (!last) return all;
  return [
    last,
    ...all
      .filter((notice) => notice !== last)
      // Another ID: when it is the most important one later, it is shown again and then stays
      .map((notice) => (notice.stays ? { ...notice, id: `${notice.id}:once`, stays: false } : notice)),
  ];
}
