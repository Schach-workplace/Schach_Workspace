// M8-T16: what this person may ask the server for during a call: video in a voice call, one presenter at a time, and
// "please turn on your microphone". It lives as long as the call, also while the call is small.
//
// Nothing here changes the microphone or the camera of somebody else. The server only tells them, and they decide.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocalParticipant, useLocalParticipantPermissions } from "@livekit/react-native";
import { mayPublishNow } from "../../../../../shared/communication/callPermissions";
import { client } from "../../../client";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { usePresenter } from "../../meetings/room/usePresenter";
import { firstName } from "../parts/callTime";
import { callErrorText } from "../start/callErrors";
import type { CallRoomState } from "./callRoomContext";
import { requestCallPermissions } from "./connectCall";
import type { CallFacts } from "./useCallFacts";
import { useScreenShare, type ScreenShare } from "./useScreenShare";

/** So long the server shows a question for the microphone. */
export const UNMUTE_ASKED_MS = 30_000;
/** The server has said yes; the media server hears it a moment later. */
const RIGHT_WAIT_MS = 3000;
const RIGHT_STEP_MS = 100;

const errorCode = (error: unknown) => (error as { code?: unknown } | null)?.code;

export type CallRequests = ReturnType<typeof useCallRequests>;

export function useCallRequests({ room, facts, nameOf }: {
  room: CallRoomState;
  facts: CallFacts | null;
  nameOf: (userId: string) => string;
}) {
  const w = useWorkspace();
  const { connection, company, connected, video, publish, meeting, onStage, facing, userChanged, setServerRights } = room;
  const { id: callId, kind } = connection.call;
  const path = `/companies/${company}/calls/${callId}`;
  const ordinary = !meeting && !onStage;
  const can = facts?.can;
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const permissions = useLocalParticipantPermissions();
  const latest = useRef({ localParticipant, permissions });
  useLayoutEffect(() => {
    latest.current = { localParticipant, permissions };
  });

  // The server may change the rights of a running call. The connection stays, and no camera starts by itself
  useEffect(() => {
    if (ordinary && facts?.live) setServerRights({ video: !!facts.video, sources: facts.sources });
  }, [ordinary, facts, setServerRights]);

  // Presenting turns a voice call into a video call, so the button is there too when the server allows it
  const mayPresent = ordinary && !!can?.present;
  const share = useScreenShare({
    kind: video || mayPresent ? "video" : kind,
    publish: mayPresent ? { sources: [...new Set([...(publish?.sources ?? []), "screen_share"])] } : publish,
    connected,
  });
  const presenter = usePresenter({
    company,
    callId,
    me: w.session?.user.id ?? "",
    presenterId: facts?.presenterId,
    connected,
    share,
  });

  const [told, setTold] = useState("");
  const [problem, setProblem] = useState("");
  const [byMe, setByMe] = useState(false);
  const [turning, setTurning] = useState(false);
  const working = useRef(false);

  // Somebody else turned on video: it is told, and my camera waits for my own tap
  const [wasVideo, setWasVideo] = useState(video);
  const [videoIsNew, setVideoIsNew] = useState(false);
  if (video !== wasVideo) {
    setWasVideo(video);
    setVideoIsNew(video && !byMe && !facts?.presenterId);
  }
  if (videoIsNew && isCameraEnabled) setVideoIsNew(false);

  /** Voice call: it becomes a video call, and only my own camera starts. */
  async function turnOnVideo() {
    if (working.current) return;
    working.current = true;
    setTurning(true);
    setTold("");
    setProblem("");
    setByMe(true);
    let changed = false;
    try {
      const check = await requestCallPermissions("video");
      if (check.audioOnly) {
        setTold(check.warning);
        return;
      }
      const answer = await client.requestCall<{ publish?: { sources?: string[] } }>(`${path}/kind`, "POST", { kind: "video" });
      changed = true;
      setServerRights({ video: true, sources: answer.publish?.sources });
      const until = Date.now() + RIGHT_WAIT_MS;
      while (!mayPublishNow(latest.current.permissions, "camera") && Date.now() < until)
        await new Promise((resolve) => setTimeout(resolve, RIGHT_STEP_MS));
      userChanged("camera");
      await latest.current.localParticipant.setCameraEnabled(true, { facingMode: facing });
    } catch (e) {
      setProblem(changed ? "Your camera did not start. Tap Video off to try again." : `The video did not start. ${callErrorText(e)}`);
    } finally {
      if (!changed) setByMe(false);
      working.current = false;
      setTurning(false);
    }
  }

  async function askUnmute(userId: string, name: string) {
    setTold("");
    try {
      await client.requestCall(`${path}/ask-unmute`, "POST", { userId });
      setTold(`${name} is asked to turn on the microphone.`);
    } catch (e) {
      const code = errorCode(e);
      setTold(
        code === "unmute_asked"
          ? `${name} was asked a moment ago.`
          : code === "person_not_in_call"
            ? `${name} is not in the call.`
            : `${name} could not be asked. Try again.`,
      );
    }
  }

  // The question for my microphone goes away by itself, and for good when the microphone was on once
  const request = facts?.unmuteRequest;
  const asked = request ? `${request.userId}|${request.at}` : "";
  const [answered, setAnswered] = useState("");
  if (asked && asked !== answered && isMicrophoneEnabled) setAnswered(asked);
  useEffect(() => {
    if (!asked) return;
    const timer = setTimeout(() => setAnswered(asked), UNMUTE_ASKED_MS);
    return () => clearTimeout(timer);
  }, [asked]);
  const waiting = asked !== answered ? request : undefined;

  const start = async () => {
    if (!video) setByMe(true);
    await presenter.start();
  };
  /** For CallControls: Present asks the server first. */
  const present: ScreenShare = { ...share, controller: { ...share.controller, start, stop: presenter.stop } };
  return {
    /** The share itself, for the small card. */
    share,
    present,
    /** The call has a button Present. */
    mayPresent: video ? !publish || publish.sources.includes("screen_share") : mayPresent,
    presenter,
    /** Who presents instead of me, when the server knows one presenter. */
    instead:
      presenter.otherId && share.capability.visible && share.capability.supported
        ? { name: firstName(nameOf(presenter.otherId)), start: () => void presenter.start(presenter.otherId) }
        : undefined,
    /** Left out: this server or this call cannot do it. */
    turnOnVideo: !video && ordinary && can?.video ? turnOnVideo : undefined,
    /** Video begins now: its button waits. */
    turning,
    /** Somebody else made it a video call, and my camera is still off. */
    videoIsNew,
    askUnmute: ordinary && can?.askUnmute ? askUnmute : undefined,
    askedBy: waiting ? firstName(nameOf(waiting.userId)) : "",
    askedAt: waiting?.at ?? "",
    told,
    problem: problem || presenter.problem,
  };
}
