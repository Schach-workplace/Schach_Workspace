// M9-T19: the page /meeting/join. The link knows only the IDs: the title, the time and the right to join are read
// from the server for this session. Then it shows the check before the meeting.
import { router } from "expo-router";
import { useState } from "react";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { ScreenState, type ScreenStateProps } from "../../../ui/ScreenState";
import { openCall } from "../../calls/mini/callView";
import { useClock } from "../../home/useClock";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { joinFromWords } from "../meetingTimes";
import { useMeetingNames } from "../useCompanyPeople";
import { useMeeting } from "../useMeeting";
import { JoinMeetingScreen } from "./JoinMeetingScreen";

export type JoinMeetingPageProps = { meetingId: string; occurrenceId: string };

/** The route gives it a key of person, company, meeting and date. */
export function JoinMeetingPage({ meetingId, occurrenceId }: JoinMeetingPageProps) {
  const w = useWorkspace();
  const { company, foreground, call } = w;
  const view = useMeeting({ company, meetingId, occurrenceId, fallbackZone: "UTC", foreground });
  const now = useClock(foreground).getTime();
  const nameOf = useMeetingNames();
  const { meeting, occurrence } = view;
  const [shown, setShown] = useState(false);
  // The person came here from the meeting that already runs on this phone
  const [inside] = useState(() => {
    const running = call?.meeting as { occurrenceId?: unknown } | null | undefined;
    return !!occurrenceId && running?.occurrenceId === occurrenceId;
  });

  const params = { company, id: meetingId, occurrence: occurrenceId };
  const leave = () => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: "/meeting/[id]", params });
  };
  const seeMeeting = {
    label: "See the meeting",
    icon: icons.meetings,
    onPress: () => router.dismissTo({ pathname: "/meeting/[id]", params }),
  };

  const allowed = view.open && !!meeting?.canJoin && !(inside && call);
  // Once it is there it stays: it says itself when the host closes the meeting or its time is over
  if (allowed && !shown) setShown(true);
  if (meeting && occurrence && !view.cancelled && (allowed || shown)) {
    const chat = w.conversations?.find(({ id }) => id === meeting.conversationId);
    const mine = meeting.organizerId === w.session?.user.id;
    return (
      <JoinMeetingScreen
        company={company}
        meetingId={meeting.id}
        occurrenceId={occurrence.id}
        conversationId={meeting.conversationId}
        title={meeting.title}
        startAt={occurrence.startAt}
        zone={view.zone}
        oneToOne={chat?.kind === "dm"}
        roomKind={occurrence.callKind ?? meeting.callKind}
        hostName={mine ? undefined : nameOf(meeting.organizerId)}
        callId={occurrence.callId}
        mayBeOver={meeting.kind !== "instant"}
        onJoined={(conversationId) => {
          // Under the call stands the page from before, with the chat of the meeting chosen
          w.select(conversationId);
          leave();
        }}
        onClose={leave}
      />
    );
  }

  const state = ((): ScreenStateProps | null => {
    if (view.refused || !occurrenceId)
      return {
        icon: icons.meetings,
        title: "This meeting is not available",
        detail: "It was deleted, or you are not in its chat any more.",
        action: {
          label: "Open Meetings",
          icon: icons.meetings,
          onPress: () => router.dismissTo({ pathname: "/meetings", params: { company } }),
        },
      };
    if (!meeting)
      return view.problem
        ? {
            icon: icons.failed,
            title: "We could not load this meeting",
            detail: "Check your internet, then try again.",
            action: { label: "Try again", icon: icons.retry, onPress: () => void view.load() },
          }
        : null;
    if (inside && call)
      return {
        icon: icons.meetings,
        title: "You are in this meeting",
        detail: "It runs in the small window.",
        action: { label: "Open the meeting", icon: icons.next, onPress: () => void openCall() },
      };
    if (view.cancelled || !occurrence)
      return {
        icon: icons.close,
        title: "This date was cancelled or moved",
        detail: "Its page shows the other dates.",
        action: seeMeeting,
      };
    if (view.ended)
      return { icon: icons.done, title: "This meeting is over", detail: "Its page shows what came out of it.", action: seeMeeting };
    if (!meeting.invited)
      return {
        icon: icons.info,
        title: "You are not invited",
        detail: "Ask the host, then you can join.",
        action: seeMeeting,
      };
    if (!view.open)
      return {
        icon: icons.time,
        title: `You can join from ${joinFromWords(occurrence.startAt, view.zone, now)}`,
        detail: "This page opens the check before the meeting then.",
        action: seeMeeting,
      };
    return { icon: icons.notAllowed, title: "You cannot join this meeting", detail: "Ask the host of the meeting.", action: seeMeeting };
  })();

  return (
    <PageFrame page="/meeting/join" id={meetingId} title={meeting?.title ?? "Join meeting"} offlineTitle="Meetings need internet">
      {state ? <ScreenState {...state} /> : <Loading label="Loading the meeting" />}
    </PageFrame>
  );
}
