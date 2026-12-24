// T038 on mobile: the lobby of one meeting occurrence (members and guests in
// one list, the server's one admission state machine). Everyone who can read
// the meeting sees who waits and who is in; the host admits, turns away or
// removes people, locks the meeting and sets who waits.
// M9-T03: the rules live in features/meetings/useLobby. This file only draws.
import type { ReactNode } from "react";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { StatusNotice } from "./MobileUI";
import { copy as copyStyle } from "./copy";
import { useLobby } from "./features/meetings/useLobby";
import {
  MEETING_CAPACITY_MIN,
  lobbyEntryName,
  seatsText,
  type LobbyEntry,
} from "../../shared/communication/meetingLobby";

export default function MeetingLobbySheet(props: Parameters<typeof LobbyContent>[0]) {
  return <LobbyContent key={JSON.stringify([props.company, props.meetingId, props.occurrenceId])} {...props} />;
}

function LobbyContent({
  company,
  meetingId,
  occurrenceId,
  title,
  names,
  onClose,
  pollMs,
  reconnecting = false,
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  names: (userId: string) => string;
  onClose: () => void;
  pollMs?: number;
  reconnecting?: boolean;
}) {
  const {
    lobby, waiting, inMeeting, host, readError, refresh, notice, busy, letIn, refuse, remove, setLocked, setMode,
    seats, seatsTyped, setSeats, maxSeats, saveSeats,
  } = useLobby({ company, meetingId, occurrenceId, pollMs, reconnecting });
  const row = (e: LobbyEntry, actions: ReactNode) => (
    <Box key={e.id} accessibilityLabel={`${lobbyEntryName(e, names)}, ${e.state}`} style={copyStyle.stack}>
      <Text style={ui.title}>{lobbyEntryName(e, names)}</Text>
      {host && <Box style={ui.row}>{actions}</Box>}
    </Box>
  );
  return (
    <Sheet title={`Lobby · ${title}`} onClose={onClose} busy={!!busy}>
      {!!notice && <StatusNotice tone="error">{notice}</StatusNotice>}
      {!!readError && (
        <StatusNotice tone="error" action={<Action title="Retry lobby" onPress={() => void refresh()} />}>
          {readError}
        </StatusNotice>
      )}
      {reconnecting && <Text style={ui.subtitle}>Rechecking host access…</Text>}
      {!lobby && !readError && <Text style={ui.subtitle}>Loading lobby…</Text>}
      {lobby && !readError && (
        <>
          <Text style={copyStyle.text}>
            {(lobby.lobby.locked ? "Locked: nobody new can join. " : "") + seatsText(lobby.lobby)}
          </Text>
          <Text style={ui.subtitle}>{`Waiting (${waiting.length})`}</Text>
          {waiting.length === 0 && <Text style={copyStyle.text}>Nobody is waiting.</Text>}
          {waiting.map((e) =>
            row(
              e,
              <>
                <Action primary title="Admit" disabled={!!busy} onPress={() => void letIn(e)} />
                <Action title="Turn away" disabled={!!busy} onPress={() => void refuse(e)} />
              </>,
            ),
          )}
          <Text style={ui.subtitle}>{`In the meeting (${inMeeting.length})`}</Text>
          {inMeeting.map((e) =>
            row(e, <Action title="Remove" disabled={!!busy} onPress={() => void remove(e)} />),
          )}
          {host && (
            <Box style={copyStyle.stack}>
              <Text style={ui.subtitle}>Admission settings</Text>
              <Box style={ui.row}>
                <Action
                  title={lobby.lobby.locked ? "Unlock meeting" : "Lock meeting"}
                  disabled={!!busy}
                  onPress={() => void setLocked(!lobby.lobby.locked)}
                />
                <Action
                  title={lobby.lobby.lobbyMode === "everyone" ? "Only guests wait" : "Everyone waits"}
                  disabled={!!busy}
                  onPress={() => void setMode(lobby.lobby.lobbyMode === "everyone" ? "guests" : "everyone")}
                />
              </Box>
              <Text style={copyStyle.text}>{`Seats (${MEETING_CAPACITY_MIN}–${maxSeats})`}</Text>
              <TextInput
                accessibilityLabel="Seats"
                keyboardType="number-pad"
                value={seats}
                editable={!busy}
                onChangeText={setSeats}
              />
              <Action primary title="Save seats" disabled={!!busy || !seatsTyped} onPress={() => void saveSeats()} />
            </Box>
          )}
        </>
      )}
    </Sheet>
  );
}
