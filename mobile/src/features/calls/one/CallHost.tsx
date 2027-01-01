// M8-T04.1: draws the running call in the window on top and picks its page. After the call it draws the card.
// CallRuntime.tsx loads it with the first call.
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { parseCallMeeting } from "../../../../../shared/communication/callPermissions";
import { conversationDisplayName } from "../../../../../shared/communication/identity";
import { CallOutlet } from "../../../calls/stage/callOutlet";
import type { CallPerson } from "../../../ui/CallerCard";
import { useTakeBack } from "../../../ui/Message";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { CallConnection } from "../../shell/workspaceTypes";
import { CallRoom } from "../engine/CallRoom";
import { GroupCall } from "../group/GroupCall";
import { ConsentSheet } from "../incoming/ConsentSheet";
import { CallSurface } from "../parts/CallSurface";
import { firstName } from "../parts/callTime";
import { MeetingSlot } from "../parts/MeetingSlot";
import { CallBlockedScreen } from "./CallBlockedScreen";
import { showCallCard, useCallCard, type CallCard } from "./callCards";
import { CallEndedScreen } from "./CallEndedScreen";
import { completeTrace, traceEnding } from "./callTrace";
import { OneCall, type CallTrace } from "./OneCall";
import { useCallAgain } from "./useCallAgain";
import { useOpenChat } from "./useOpenChat";

interface Seen {
  callId: string;
  company: string;
  conversationId: string;
  video: boolean;
  trace: CallTrace;
}

/** The direct chat of this company, and the person in it. */
function useDirectChat(id: string | undefined) {
  const w = useWorkspace();
  const chat = id ? w.conversations.find((one) => one.id === id && one.kind === "dm") : undefined;
  if (!chat) return null;
  const person: CallPerson = { id: chat.peerId ?? "", name: conversationDisplayName(chat, w.work?.people ?? []) };
  return { person, open: !chat.archived && !chat.postingBlocked && w.work?.me?.role !== "viewer" };
}

/** With a person: the page for two. Without: tiles, for a group, a huddle, a voice room and a stage. */
interface Drawn {
  callId: string;
  person: CallPerson | null;
}

/** Nothing but a chat with a call in it. A huddle, a voice room and a stage of a direct chat have tiles too. */
const ordinary = ({ call, meeting, place }: CallConnection) => !meeting && !place && !call.mode && !call.stage;

export function CallHost() {
  const w = useWorkspace();
  const { call } = w;
  const callId = call?.call.id ?? "";
  const direct = useDirectChat(call?.call.conversationId);
  const meeting = !!parseCallMeeting(call?.meeting);
  // A call can come before its chat is read. The page may change then, the connection around it stays.
  // A person who was known stays, also when the chat goes away during the call
  const [drawn, setDrawn] = useState<Drawn>({ callId: "", person: null });
  const known = drawn.callId === callId ? drawn.person : null;
  const person = known ?? (call && ordinary(call) && direct ? direct.person : null);
  if (drawn.callId !== callId || person !== drawn.person) setDrawn({ callId, person });

  const seen = useRef<Seen | null>(null);
  const company = call?.companyId || w.company;
  const conversationId = call?.call.conversationId ?? "";
  const video = call?.call.kind === "video";
  const note = useCallback(
    (news: CallTrace) => {
      const before = seen.current?.callId === callId ? seen.current.trace : {};
      seen.current = { callId, company, conversationId, video, trace: { ...before, ...news } };
    },
    [callId, company, conversationId, video],
  );
  const scope = `${w.company}|${w.session?.user.id ?? ""}`;
  // The answer of the server can come after a new call, another company or a sign-out
  const latest = useRef({ callId, scope });
  useLayoutEffect(() => {
    latest.current = { callId, scope };
  });
  useEffect(
    () => () => {
      latest.current = { callId: "", scope: "" };
    },
    [],
  );
  const finish = useEffectEvent(async (last: Seen) => {
    if (!w.session || last.company !== w.company) return;
    const endedAt = Date.now();
    const trace = await completeTrace(last.trace, last.company, last.callId);
    const result = traceEnding(trace, endedAt);
    if (!result || latest.current.callId || latest.current.scope !== scope) return;
    showCallCard({ type: "ended", company: last.company, conversationId: last.conversationId, video: last.video, ...result });
  });
  useEffect(() => {
    if (callId) {
      showCallCard(null);
      return;
    }
    const last = seen.current;
    seen.current = null;
    if (last) void finish(last);
  }, [callId]);
  // A card of another company or person is never shown
  useEffect(() => () => showCallCard(null), [scope]);

  const card = useCallCard();
  // A call runs, or has a page that says what is wrong: an older "Could not call" is not true any more
  const takeBack = useTakeBack();
  const settled = !!callId || !!card;
  useEffect(() => {
    if (settled) takeBack("call");
  }, [settled, takeBack]);
  return (
    <>
      {meeting ? (
        <MeetingSlot />
      ) : call ? (
        <CallRoom>
          {person ? <OneCall key={callId} person={direct?.person ?? person} note={note} /> : <GroupCall key={callId} />}
        </CallRoom>
      ) : card && card.company === w.company ? (
        <Card card={card} />
      ) : null}
      <CallOutlet />
    </>
  );
}

function Card({ card }: { card: CallCard }) {
  const direct = useDirectChat(card.conversationId);
  const openChat = useOpenChat();
  const again = useCallAgain();
  const person = direct?.person ?? { id: "", name: "Workspace" };
  const close = () => showCallCard(null);
  const call = () => void again.start(card.conversationId, card.video);
  const message = direct?.open
    ? () => {
        close();
        openChat(card.conversationId);
      }
    : undefined;
  return (
    <CallSurface onBack={close}>
      {card.type === "ended" ? (
        <CallEndedScreen
          person={person}
          ending={card.ending}
          talked={card.talked}
          onCallAgain={direct?.open ? call : undefined}
          starting={again.starting}
          onMessage={message}
          onClose={close}
        />
      ) : (
        <CallBlockedScreen name={firstName(person.name)} onCall={call} starting={again.starting} onMessage={message} onClose={close} />
      )}
      <ConsentSheet {...again.consent} />
    </CallSurface>
  );
}
