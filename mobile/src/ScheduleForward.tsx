// Connect 2.0 T027: scheduled send and forwarding on mobile, at parity with
// the web. The schedule sheet names the IANA time zone and asks which instant
// of a repeated hour; the list above the composer shows the sender's pending
// and failed schedules of the room; the forward sheet previews what the
// destination receives. The server checks everything again.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Share } from "react-native";
import { Box, Text, TextInput } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { client, NativeApiError } from "./client";
import * as Crypto from "expo-crypto";
import { messageBodyProblem, messagePreview } from "../../shared/communication/richText";
import {
  defaultScheduleLocal,
  describeScheduleTime,
  deviceTimeZone,
  forwardDestinations,
  forwardPath,
  forwardPreviewNotes,
  forwardPreviewPath,
  forwardRefusalText,
  localTimeIn,
  resolveSchedule,
  roomSchedules,
  scheduleConflictText,
  scheduleEditRequest,
  scheduleFailureText,
  scheduledCancelPath,
  scheduledDismissPath,
  scheduledEditPath,
  scheduledListPath,
  scheduledStore,
  type ForwardPreview,
  type ScheduleChoice,
  type ScheduledMessage,
} from "../../shared/communication/scheduling";
import type { Conversation, Message } from "./Workspace";

export interface ScheduleValue {
  local: string;
  zone: string;
  choice: ScheduleChoice;
}

const companyPath = (company: string, path: string) => `/companies/${encodeURIComponent(company)}${path}`;

/** Date, time and IANA zone as text fields, with the instant read back. */
function ScheduleFields({
  initialLocal,
  initialZone,
  onChange,
}: {
  initialLocal?: string;
  initialZone?: string;
  onChange: (value: ScheduleValue) => void;
}) {
  const device = useMemo(() => deviceTimeZone(), []);
  const [zone, setZone] = useState(initialZone || device);
  const start = initialLocal || defaultScheduleLocal(Date.now(), zone);
  const [date, setDate] = useState(start.slice(0, 10));
  const [time, setTime] = useState(start.slice(11));
  const [fold, setFold] = useState("");
  const local = `${date}T${time}`;
  const choice = resolveSchedule(local, zone.trim(), Date.now(), fold);
  useEffect(() => {
    onChange({ local, zone: zone.trim(), choice });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local, zone, fold]);
  return (
    <Box>
      <Text accessibilityRole="header" style={ui.subtitle}>Send at</Text>
      <TextInput
        accessibilityLabel="Date (YYYY-MM-DD)"
        placeholder="YYYY-MM-DD"
        value={date}
        onChangeText={(v: string) => {
          setFold("");
          setDate(v.trim());
        }}
        style={ui.input}
      />
      <TextInput
        accessibilityLabel="Time (24-hour HH:MM)"
        placeholder="HH:MM"
        value={time}
        onChangeText={(v: string) => {
          setFold("");
          setTime(v.trim());
        }}
        style={ui.input}
      />
      <TextInput
        accessibilityLabel="Time zone (IANA, for example Asia/Kolkata)"
        autoCapitalize="none"
        autoCorrect={false}
        value={zone}
        onChangeText={(v: string) => {
          setFold("");
          setZone(v);
        }}
        style={ui.input}
      />
      {zone.trim() !== device && (
        <Action quiet title={`Use this device's zone (${device})`} onPress={() => setZone(device)} />
      )}
      {choice.candidates.length > 1 && (
        <Box accessibilityLabel={`This time happens twice in ${zone}. Choose one.`}>
          {choice.candidates.map((candidate) => (
            <Action
              key={candidate}
              quiet
              selected={fold === candidate}
              title={describeScheduleTime(candidate, zone.trim())}
              onPress={() => setFold(candidate)}
            />
          ))}
        </Box>
      )}
      {choice.sendAt ? (
        <Text accessibilityLiveRegion="polite" style={ui.subtitle}>
          Sends {describeScheduleTime(choice.sendAt, zone.trim())}
          {zone.trim() !== device ? ` · your time ${describeScheduleTime(choice.sendAt, device)}` : ""}
        </Text>
      ) : (
        !!choice.problem && (
          <Text accessibilityRole="alert" style={ui.error}>
            {choice.problem}
          </Text>
        )
      )}
    </Box>
  );
}

/** The schedule sheet for the composer's draft (or an edit of a schedule). */
export function ScheduleSheet({
  title = "Schedule message",
  preview,
  row,
  onClose,
  onSubmit,
}: {
  title?: string;
  preview?: string;
  /** Editing an existing schedule: its text is editable too. */
  row?: ScheduledMessage;
  onClose: () => void;
  onSubmit: (value: ScheduleValue, body?: string) => Promise<void>;
}) {
  const [value, setValue] = useState<ScheduleValue | null>(null);
  const [body, setBody] = useState(row?.body ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Sheet title={title} onClose={onClose} busy={busy}>
      {!!preview && (
        <Box style={ui.quote}>
          <Text numberOfLines={4}>{preview}</Text>
        </Box>
      )}
      {row && (
        <TextInput
          accessibilityLabel="Message text"
          multiline
          maxLength={20000}
          value={body}
          onChangeText={setBody}
          style={ui.input}
        />
      )}
      <ScheduleFields initialLocal={row?.localTime} initialZone={row?.timeZone} onChange={setValue} />
      <Text style={ui.subtitle}>
        Scheduling needs a connection now; the server sends it at that time even if this phone is off. It is sent only
        if you can still post here then.
      </Text>
      {!!error && (
        <Text accessibilityRole="alert" style={ui.error}>
          {error}
        </Text>
      )}
      <Action
        primary
        busy={busy}
        title={row ? "Save" : "Schedule"}
        disabled={busy || !value?.choice.sendAt}
        onPress={() => {
          if (!value?.choice.sendAt) return;
          if (row) {
            const problem = messageBodyProblem(body, row.format ?? "");
            if (problem) return setError(problem);
          }
          setBusy(true);
          setError("");
          onSubmit(value, row ? body : undefined)
            .catch((e: Error) => setError(e.message))
            .finally(() => setBusy(false));
        }}
      />
    </Sheet>
  );
}

/** Loads the signed-in user's schedules into the shared store. */
export function useScheduledMessages(company: string, userId: string, enabled: boolean) {
  const key = scheduledStore.key(company, userId);
  const rows = useSyncExternalStore(scheduledStore.subscribe, () => scheduledStore.get(key));
  const reload = useCallback(async () => {
    const answer = await client.request<{ scheduledMessages: ScheduledMessage[] }>(
      companyPath(company, scheduledListPath()),
    );
    scheduledStore.set(key, answer.scheduledMessages ?? []);
  }, [company, key]);
  useEffect(() => {
    if (!enabled || !company || !userId) return;
    void reload().catch(() => {});
    const timer = setInterval(() => void reload().catch(() => {}), 30_000);
    return () => clearInterval(timer);
  }, [enabled, company, userId, reload]);
  return { key, rows, reload };
}

/** The room's pending and failed schedules, above the composer. */
export function ScheduledMessages({
  company,
  storeKey,
  rows,
  conversationId,
  reload,
}: {
  company: string;
  storeKey: string;
  rows: readonly ScheduledMessage[];
  conversationId: string;
  reload: () => Promise<void>;
}) {
  const mine = roomSchedules(rows, conversationId);
  const device = useMemo(() => deviceTimeZone(), []);
  const [editing, setEditing] = useState<ScheduledMessage | null>(null);
  const [notice, setNotice] = useState("");
  if (!mine.length && !notice && !editing) return null;
  async function lostRace(e: unknown) {
    if (e instanceof NativeApiError && e.status === 409) {
      setNotice(scheduleConflictText(e.code));
      await reload().catch(() => {});
      return;
    }
    throw e;
  }
  return (
    <Box accessibilityLabel="Scheduled messages">
      {mine.map((row) => (
        <Box key={row.id} style={ui.quote}>
          <Text numberOfLines={3}>{messagePreview(row.body, { format: row.format }, 120) || "Message"}</Text>
          {row.status === "failed" ? (
            <Text accessibilityRole="alert" style={ui.error}>
              {scheduleFailureText(row.failureReason)}
            </Text>
          ) : (
            <Text style={ui.subtitle}>
              Scheduled for {describeScheduleTime(row.sendAt, row.timeZone)}
              {row.timeZone !== device ? ` · your time ${localTimeIn(row.sendAt, device).replace("T", " ")}` : ""}
            </Text>
          )}
          <Box layout="row">
            {row.status === "scheduled" ? (
              <>
                <Action quiet title="Edit" onPress={() => setEditing(row)} />
                <Action
                  quiet
                  title="Cancel schedule"
                  onPress={() => {
                    setNotice("");
                    client
                      .request<{ scheduledMessage: ScheduledMessage }>(companyPath(company, scheduledCancelPath(row.id)), "POST", {
                        expectedVersion: row.version,
                      })
                      .then((answer) => {
                        scheduledStore.upsert(storeKey, answer.scheduledMessage);
                        setNotice("Scheduled message cancelled.");
                      })
                      .catch((e) => lostRace(e).catch((err: Error) => setNotice(err.message)));
                  }}
                />
              </>
            ) : (
              <>
                <Action
                  quiet
                  title="Share text"
                  onPress={() => {
                    Share.share({ message: row.body }).catch(() => setNotice("Sharing is not available."));
                  }}
                />
                <Action
                  quiet
                  title="Dismiss"
                  onPress={() => {
                    client
                      .request(companyPath(company, scheduledDismissPath(row.id)), "POST", {})
                      .then(() => scheduledStore.remove(storeKey, row.id))
                      .catch((e: Error) => setNotice(e.message));
                  }}
                />
              </>
            )}
          </Box>
        </Box>
      ))}
      {!!notice && <Text accessibilityLiveRegion="polite" style={ui.subtitle}>{notice}</Text>}
      {editing && (
        <ScheduleSheet
          title="Edit scheduled message"
          row={editing}
          onClose={() => setEditing(null)}
          onSubmit={async (value, body) => {
            try {
              const answer = await client.request<{ scheduledMessage: ScheduledMessage }>(
                companyPath(company, scheduledEditPath(conversationId, editing.id)),
                "PATCH",
                scheduleEditRequest(editing, { body, local: value.local, zone: value.zone, choice: value.choice }),
              );
              scheduledStore.upsert(storeKey, answer.scheduledMessage);
              setNotice("Scheduled message updated.");
            } catch (e) {
              await lostRace(e);
            }
            setEditing(null);
          }}
        />
      )}
    </Box>
  );
}

/** Forward one message: choose a room, read the preview, confirm. */
export function ForwardSheet({
  company,
  message,
  sourceConversationId,
  sourceTitle,
  rooms,
  label,
  onClose,
  onForwarded,
}: {
  company: string;
  message: Message;
  sourceConversationId: string;
  sourceTitle: string;
  rooms: readonly Conversation[];
  label: (room: Conversation) => string;
  onClose: () => void;
  onForwarded: (destination: Conversation) => void;
}) {
  const [query, setQuery] = useState("");
  const [destination, setDestination] = useState<Conversation | null>(null);
  const [preview, setPreview] = useState<ForwardPreview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // One client ID per sheet: a retry after a lost answer is the same forward.
  const clientMessageId = useRef(Crypto.randomUUID()).current;
  const options = forwardDestinations(rooms).filter((room) =>
    label(room).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  useEffect(() => {
    setPreview(null);
    setError("");
    if (!destination) return;
    let live = true;
    client
      .request<ForwardPreview>(companyPath(company, forwardPreviewPath(destination.id, sourceConversationId, message.id)))
      .then((answer) => live && setPreview(answer))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [company, destination, sourceConversationId, message.id]);
  return (
    <Sheet title="Forward message" onClose={onClose} busy={busy}>
      <Text style={ui.subtitle}>From {sourceTitle}</Text>
      <Box style={ui.quote}>
        <Text numberOfLines={6}>{messagePreview(message.body, { format: message.format }, 280) || "Attachment only"}</Text>
      </Box>
      <TextInput accessibilityLabel="Find a conversation" value={query} onChangeText={setQuery} style={ui.input} />
      <Text accessibilityRole="header" style={ui.subtitle}>Forward to</Text>
      {options.length === 0 && <Text style={ui.subtitle}>No conversation you can post in matches.</Text>}
      {options.slice(0, 50).map((room) => (
        <Action
          key={room.id}
          quiet
          selected={destination?.id === room.id}
          title={label(room)}
          onPress={() => setDestination(room)}
        />
      ))}
      {!!destination && !preview && !error && <Text style={ui.subtitle}>Checking…</Text>}
      {preview && !preview.allowed && (
        <Text accessibilityRole="alert" style={ui.error}>
          {forwardRefusalText(preview.reason)}
        </Text>
      )}
      {preview?.allowed &&
        forwardPreviewNotes(preview).map((note) => (
          <Text key={note} style={ui.subtitle}>
            • {note}
          </Text>
        ))}
      {!!error && (
        <Text accessibilityRole="alert" style={ui.error}>
          {error}
        </Text>
      )}
      <Action
        primary
        busy={busy}
        title={destination ? `Forward to ${label(destination)}` : "Forward"}
        disabled={busy || !destination || !preview?.allowed}
        onPress={() => {
          if (!destination || !preview?.allowed) return;
          setBusy(true);
          setError("");
          client
            .request(companyPath(company, forwardPath(destination.id)), "POST", {
              clientMessageId,
              sourceConversationId,
              sourceMessageId: message.id,
            })
            .then(() => onForwarded(destination))
            .catch((e: Error) => setError(e instanceof NativeApiError && e.code === "forwarding_not_allowed" ? forwardRefusalText(e.code) : e.message))
            .finally(() => setBusy(false));
        }}
      />
    </Sheet>
  );
}
