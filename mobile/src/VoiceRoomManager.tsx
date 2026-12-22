import { useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { AdminError, AdminField, useAdminAction } from "./AdminControls";
import { confirmAction } from "./confirmAction";
import { client } from "./client";
import { space } from "./mobileTheme";
import { STAGE_MAX_AUDIENCE } from "../../shared/communication/stage";
import type { HuddleState } from "../../shared/communication/huddles";

export function VoiceRoomManager({ company, conversation, state, onChanged }: {
  company: string; conversation: string; state: HuddleState; onChanged: () => Promise<void>;
}) {
  const room = state.voiceRoom;
  const [expanded, setExpanded] = useState(false);
  const [name, setName] = useState(room?.name ?? "");
  const [cap, setCap] = useState(String(room?.audienceCap ?? STAGE_MAX_AUDIENCE));
  const { busy, error, run } = useAdminAction();
  if (!state.canManage || (room && room.conversationId !== conversation)) return null;
  const archived = room?.state === "archived";
  const path = "/companies/" + encodeURIComponent(company) + "/conversations/" + encodeURIComponent(conversation) + "/voice-room";
  const validCap = /^[1-9]\d*$/.test(cap) && Number(cap) <= STAGE_MAX_AUDIENCE;

  function change(fields: object, confirmation?: string, remove = false) {
    void run(async current => {
      if (confirmation) {
        const confirmed = await confirmAction({
          title: confirmation + "?",
          description: remove ? "This disconnects participants, closes any webinar and removes the voice room. Conversation notes stay available." :
            "Archiving ends the active session and closes any webinar. You can restore the room later.",
          confirmLabel: confirmation,
        });
        if (!confirmed || !current()) return;
      }
      if (room) await client.request(path, remove ? "DELETE" : "PATCH", { expectedRoomId: room.id, expectedVersion: room.version, ...fields });
      else await client.request(path, "POST", fields);
      if (current()) await onChanged();
    });
  }

  return <Box style={{ gap: space.sm }}>
    <Action title={room ? "Manage voice room" : "Set up voice room"} expanded={expanded}
      disabled={busy} onPress={() => setExpanded(!expanded)} />
    {expanded && <>
      {!archived && <>
      <AdminField label="Voice room name" value={name} onChange={setName} disabled={busy} />
      {name.trim().length > 80 && <AdminError message="Use a name of up to 80 characters." />}
      <Action primary title={room ? "Rename voice room" : "Create voice room"}
        disabled={busy || !name.trim() || name.trim().length > 80 || name.trim() === room?.name}
        onPress={() => change({ name: name.trim() })} />
      </>}
      {room && <>
        {!archived && <>
          <Text style={ui.subtitle}>{state.session ? "Stage mode can change after the session ends." :
            "On a stage, listeners join muted and moderators choose speakers."}</Text>
          <Action title={room.stage ? "Turn off stage" : "Make a stage"} disabled={busy || !!state.session}
            onPress={() => change({ stage: !room.stage })} />
          {room.stage && <>
            <AdminField label="Audience limit" value={cap} onChange={setCap} disabled={busy} numeric />
            <Text style={ui.subtitle}>Choose 1 to {STAGE_MAX_AUDIENCE} listeners.</Text>
            <Action title="Save audience limit" disabled={busy || !validCap || Number(cap) === room.audienceCap}
              onPress={() => change({ audienceCap: Number(cap) })} />
          </>}
        </>}
        <Action title={archived ? "Restore voice room" : "Archive voice room"} disabled={busy}
          onPress={() => change({ archived: !archived }, archived ? undefined : "Archive voice room")} />
        <Action title="Delete voice room" disabled={busy} onPress={() => change({}, "Delete voice room", true)} />
      </>}
      <AdminError message={error} />
      {!!error && <Action title="Reload voice room" onPress={() => void onChanged()} disabled={busy} />}
    </>}
  </Box>;
}
