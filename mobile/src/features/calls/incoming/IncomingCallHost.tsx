// M8-T09: the call that rings now, over every page of the open app. Put it once in the root layout.
import { router } from "expo-router";
import { supportsNativeCalls } from "../../../CallRuntime";
import { useIosCallKitPresentsCalls } from "../../../callsNative/iosCallKitState";
import { conversationRights } from "../../chat/logic/conversationRights";
import { useCompanyLook } from "../../look/useCompanyLook";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { ConsentSheet } from "./ConsentSheet";
import { IncomingCallScreen } from "./IncomingCallScreen";
import { useIncomingCalls } from "./useIncomingCalls";

export function IncomingCallHost() {
  const { session, company, policyEpoch } = useWorkspace();
  // T031: on an iPhone that rings through CallKit, CallKit is the only incoming call screen.
  const callKit = useIosCallKitPresentsCalls();
  if (!session || !company || !supportsNativeCalls() || callKit) return null;
  return <IncomingCall key={`${session.user.id}:${company}:${policyEpoch}`} />;
}

function IncomingCall() {
  const w = useWorkspace();
  const look = useCompanyLook();
  const { ring, busy, failure, consent, respond } = useIncomingCalls();
  if (!ring) return null;

  const chat = w.conversations.find(({ id }) => id === ring.conversationId);
  const mayWrite =
    !!chat &&
    !conversationRights({
      conversation: chat,
      mine: undefined,
      companyRole: w.work?.me.role,
      foreground: w.foreground,
      forwarding: false,
    }).readOnly;
  // Without internet the call still rings, so the screen stays and says why the reply did not open
  const reply = async (id: string) => {
    if ((await respond(ring, false)) === "failed") return;
    w.select(id);
    router.push({ pathname: "/chat/[id]", params: { id, company: w.company, write: "1" } });
  };

  return (
    <IncomingCallScreen
      call={ring}
      look={look}
      busy={busy}
      error={failure}
      onAnswer={() => void respond(ring, true)}
      onDecline={() => void respond(ring, false)}
      onReply={mayWrite ? () => void reply(chat.id) : undefined}
    >
      <ConsentSheet view={consent.view} onAnswer={consent.answer} />
    </IncomingCallScreen>
  );
}
