// T039 on mobile: a muted or stopped person's own state during the call, with
// the one way out the server allows (they lift it themselves). Put inside the
// LiveKitRoom: after "Unmute me" the microphone goes back on as soon as the
// call provider allows it.
import { useCallback, useEffect, useRef } from "react";
import { useLocalParticipant, useLocalParticipantPermissions } from "@livekit/react-native";
import { Text, Box } from "./GluestackUI";
import { Action } from "./ConnectUI";
import { useMeetingModeration } from "./useMeetingModeration";
import { mayPublishNow, ownRestrictions, type RestoreAction } from "../../shared/communication/callPermissions";

// A press on "Unmute me" counts for this long: the microphone never comes on
// later, when the person no longer expects it.
const RESTORE_MS = 30_000;

export function CallModerationBar({ company, meetingId, occurrenceId, textStyle }: { company: string; meetingId: string; occurrenceId: string; textStyle?: object }) {
  const { state, busy, notice, run } = useMeetingModeration(company, meetingId, occurrenceId);
  const permissions = useLocalParticipantPermissions();
  const { localParticipant } = useLocalParticipant();
  const wanted = useRef(new Map<RestoreAction, number>());
  const apply = useCallback(() => {
    for (const [action, until] of [...wanted.current]) {
      if (Date.now() > until) {
        wanted.current.delete(action);
        continue;
      }
      if (!mayPublishNow(permissions, action === "unmute_self" ? "microphone" : "camera")) continue;
      wanted.current.delete(action);
      const on = action === "unmute_self" ? localParticipant.setMicrophoneEnabled(true) : localParticipant.setCameraEnabled(true);
      // The call controls show the device's state and its own errors.
      void Promise.resolve(on).catch(() => undefined);
    }
  }, [permissions, localParticipant]);
  useEffect(apply, [apply]);
  async function restore(action: RestoreAction) {
    if (!(await run(action, action))) return;
    wanted.current.set(action, Date.now() + RESTORE_MS);
    apply();
  }
  const items = ownRestrictions(state?.me);
  if (items.length === 0 && !notice) return null;
  return (
    <Box accessibilityLabel="Your microphone and video">
      {!!notice && (
        <Text accessibilityRole="alert" style={textStyle}>
          {notice}
        </Text>
      )}
      {items.map((item) => (
        <Box key={item.key}>
          <Text accessibilityLiveRegion="polite" style={textStyle}>
            {item.text}
          </Text>
          {!!item.action && <Action primary title={item.label!} disabled={!!busy} onPress={() => void restore(item.action!)} />}
        </Box>
      ))}
    </Box>
  );
}
