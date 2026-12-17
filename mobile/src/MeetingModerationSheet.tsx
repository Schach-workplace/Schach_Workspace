// T039 on mobile: host roles and moderation for one meeting occurrence.
// Everyone who can read the meeting sees who hosts it and who is in it; the
// host and co-hosts get the controls the server allows them (it checks,
// audits and enforces every action). A person's own restrictions come with
// the one way out the server allows: they unmute or restart their video
// themselves (consent); nobody else can.
import { Alert } from "react-native";
import { Text, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { StatusNotice } from "./MobileUI";
import { copy as copyStyle } from "./copy";
import { useMeetingModeration } from "./useMeetingModeration";
import {
  audioLockText,
  meetingActions,
  participantActions,
  roleLabel,
  type OfferedAction,
} from "../../shared/communication/meetingModeration";

type RunOptions = Parameters<ReturnType<typeof useMeetingModeration>["run"]>[2];

/** Asks before a destructive action; resolves true to go ahead. */
function confirmNative(text: string): Promise<boolean> {
  return new Promise((resolve) =>
    Alert.alert("Are you sure?", text, [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: "Continue", style: "destructive", onPress: () => resolve(true) },
    ]),
  );
}

export default function MeetingModerationSheet({
  company,
  meetingId,
  occurrenceId,
  title,
  userId,
  onClose,
  confirm = confirmNative,
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  userId: string;
  onClose: () => void;
  confirm?: (text: string) => Promise<boolean>;
}) {
  const { state, busy, notice, told, run } = useMeetingModeration(company, meetingId, occurrenceId);

  async function offer(o: OfferedAction, key: string, options: RunOptions = {}) {
    if (o.confirm && !(await confirm(o.confirm))) return;
    await run(key, o.action, options);
  }

  const me = state?.me;
  const host = state?.participants.find((p) => p.id === state.hostId);
  return (
    <Sheet title={`People & controls · ${title}`} onClose={onClose} busy={!!busy}>
      {!!notice && <StatusNotice tone="error">{notice}</StatusNotice>}
      {!!told && <StatusNotice tone="success">{told}</StatusNotice>}
      {!state && !notice && <Text style={copyStyle.text}>Loading meeting controls…</Text>}
      {state && me && (
        <Box style={copyStyle.stack}>
          <Text style={copyStyle.text}>
            {state.ended
              ? "This meeting was ended for everyone."
              : `Host: ${host?.name ?? "unknown"}${state.hostAvailable ? "" : " (no longer here)"}${state.locked ? " · Locked" : ""}${state.audioLocked ? ` · ${audioLockText(state)}` : ""}`}
          </Text>
          {me.removed && <Text style={copyStyle.text}>A host removed you from this meeting. You can join again only if a host lets you back in.</Text>}
          {!me.removed && me.audioMuted && (
            <Box style={copyStyle.stack}>
              <Text style={copyStyle.text}>{me.unmuteRequested ? "A host asks you to unmute." : "A host muted you."}</Text>
              {me.canUnmute ? (
                <Action primary title="Unmute me" disabled={!!busy} onPress={() => void run("self-audio", "unmute_self")} />
              ) : (
                <Text style={copyStyle.text}>The host has not allowed participants to unmute.</Text>
              )}
            </Box>
          )}
          {!me.removed && me.videoStopped && (
            <Action title="Start my video" disabled={!!busy} onPress={() => void run("self-video", "start_video_self")} />
          )}
          {meetingActions(state).length > 0 && (
            <Box style={ui.row}>
              {meetingActions(state).map((o) => (
                <Action
                  key={o.action}
                  title={o.label}
                  disabled={!!busy}
                  onPress={() =>
                    void offer(o, o.action, {
                      ...(o.action === "mute_all" ? { allowUnmute: state.allowUnmute } : {}),
                      ...(o.action === "set_allow_unmute" ? { allowUnmute: !state.allowUnmute } : {}),
                      ...(o.action === "lock" ? { locked: !state.locked } : {}),
                    })
                  }
                />
              ))}
            </Box>
          )}
          <Text style={ui.subtitle}>People</Text>
          {state.participants.length === 0 && <Text style={copyStyle.text}>Nobody has joined yet.</Text>}
          {state.participants.map((p) => {
            const role = roleLabel(p.role);
            const status = [p.audioMuted && "Muted", p.videoStopped && "Video stopped", p.shareStopped && "Screen share stopped", p.removed && "Removed"].filter(Boolean) as string[];
            const offered = participantActions(me, p, userId);
            return (
              <Box key={p.kind + p.id} accessibilityLabel={[p.name, p.guest ? "guest" : "", role, ...status].filter(Boolean).join(", ")} style={copyStyle.stack}>
                <Text style={ui.title}>{[p.name, p.guest ? "Guest" : "", role].filter(Boolean).join(" · ")}</Text>
                {status.length > 0 && <Text style={copyStyle.text}>{status.join(" · ")}</Text>}
                {offered.length > 0 && (
                  <Box style={ui.row}>
                    {offered.map((o) => (
                      <Action key={o.action} title={o.label} disabled={!!busy} onPress={() => void offer(o, o.action + p.id, { target: p })} />
                    ))}
                  </Box>
                )}
              </Box>
            );
          })}
        </Box>
      )}
    </Sheet>
  );
}
