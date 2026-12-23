// T038 on mobile: the lobby of one meeting occurrence (members and guests in
// one list, the server's one admission state machine). Everyone who can read
// the meeting sees who waits and who is in; the host admits, turns away or
// removes people, locks the meeting and sets who waits.
import { useCallback, useState, type ReactNode } from "react";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { StatusNotice } from "./MobileUI";
import { client, NativeApiError } from "./client";
import { useMeetingPoll } from "./useMeetingPoll";
import { copy as copyStyle } from "./copy";
import { isRefused, notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
import {
  MEETING_CAPACITY_MAX,
  MEETING_CAPACITY_MIN,
  capacityProblem,
  lobbyEntryName,
  lobbyErrorText,
  lobbyPaths,
  lobbyQueue,
  parseMeetingLobby,
  seatsText,
  type LobbyEntry,
} from "../../shared/communication/meetingLobby";

function errorText(e: unknown, fallback: string) {
  if (e instanceof NativeApiError) return lobbyErrorText(e.code, e.message || fallback);
  return (e as Error)?.message || fallback;
}

function describeReadError(e: unknown) {
  return isRefused(e) ? notAvailableText : errorText(e, "The lobby could not be loaded. Retry.");
}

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
  pollMs = 3000,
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
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [capacity, setCapacity] = useState<string | null>(null);

  const read = useCallback(async () => {
    const next = parseMeetingLobby(await client.request<unknown>(lobbyPaths.view(company, meetingId, occurrenceId)));
    if (!next || next.lobby.occurrenceId !== occurrenceId) throw Error("The lobby could not be read.");
    return next;
  }, [company, meetingId, occurrenceId]);
  const { data: lobby, refresh: load, error: readError, denied } = useMeetingPoll(read, pollMs, describeReadError);
  const sent = useUnsavedForm(capacity !== null && capacity !== String(lobby?.lobby.capacity));
  if (denied && capacity !== null) setCapacity(null);

  async function act(key: string, run: () => Promise<unknown>) {
    setBusy(key);
    setNotice("");
    try {
      await run();
    } catch (e) {
      setNotice(errorText(e, "The change could not be saved. Retry."));
    } finally {
      setBusy("");
      void load();
    }
  }
  const decide = (e: LobbyEntry, action: "admit" | "reject" | "remove") =>
    act(action + e.id, () =>
      client.request(lobbyPaths.decide(company, meetingId, e.id, action), "POST", { expectedVersion: e.version }),
    );

  const host = !!lobby?.lobby.canManage && !readError && !reconnecting;
  const maxCapacity = lobby?.lobby.maxCapacity ?? MEETING_CAPACITY_MAX;
  const { waiting, inMeeting } = lobbyQueue(lobby?.entries ?? []);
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
        <StatusNotice tone="error" action={<Action title="Retry lobby" onPress={() => void load()} />}>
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
                <Action primary title="Admit" disabled={!!busy} onPress={() => void decide(e, "admit")} />
                <Action title="Turn away" disabled={!!busy} onPress={() => void decide(e, "reject")} />
              </>,
            ),
          )}
          <Text style={ui.subtitle}>{`In the meeting (${inMeeting.length})`}</Text>
          {inMeeting.map((e) =>
            row(e, <Action title="Remove" disabled={!!busy} onPress={() => void decide(e, "remove")} />),
          )}
          {host && lobby && (
            <Box style={copyStyle.stack}>
              <Text style={ui.subtitle}>Admission settings</Text>
              <Box style={ui.row}>
                <Action
                  title={lobby.lobby.locked ? "Unlock meeting" : "Lock meeting"}
                  disabled={!!busy}
                  onPress={() =>
                    void act("lock", () =>
                      client.request(lobbyPaths.lock(company, meetingId), "POST", {
                        occurrenceId,
                        locked: !lobby.lobby.locked,
                      }),
                    )
                  }
                />
                <Action
                  title={lobby.lobby.lobbyMode === "everyone" ? "Only guests wait" : "Everyone waits"}
                  disabled={!!busy}
                  onPress={() =>
                    void act("mode", () =>
                      client.request(lobbyPaths.settings(company, meetingId), "POST", {
                        occurrenceId,
                        lobbyMode: lobby.lobby.lobbyMode === "everyone" ? "guests" : "everyone",
                      }),
                    )
                  }
                />
              </Box>
              <Text style={copyStyle.text}>{`Seats (${MEETING_CAPACITY_MIN}–${maxCapacity})`}</Text>
              <TextInput
                accessibilityLabel="Seats"
                keyboardType="number-pad"
                value={capacity ?? String(lobby.lobby.capacity)}
                editable={!busy}
                onChangeText={setCapacity}
              />
              <Action
                primary
                title="Save seats"
                disabled={!!busy || capacity === null}
                onPress={() => {
                  const value = Number(capacity);
                  const problem = capacityProblem(value, maxCapacity);
                  if (problem) {
                    setNotice(problem);
                    return;
                  }
                  void act("capacity", async () => {
                    await client.request(lobbyPaths.settings(company, meetingId), "POST", {
                      occurrenceId,
                      capacity: value,
                    });
                    sent();
                    setCapacity(null);
                  });
                }}
              />
            </Box>
          )}
        </>
      )}
    </Sheet>
  );
}
