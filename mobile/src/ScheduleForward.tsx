// Connect 2.0 T027: scheduled send and forwarding on mobile, at parity with
// the web. The schedule sheet names the IANA time zone and asks which instant
// of a repeated hour; the list above the composer shows the sender's pending
// and failed schedules of the room; the forward sheet previews what the
// destination receives. The server checks everything again.
import { useEffect, useRef, useState } from "react";
import { Box, Text, TextInput } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { client, NativeApiError } from "./client";
import * as Crypto from "expo-crypto";
import { messagePreview } from "../../shared/communication/richText";
import { EXTERNAL_CHANNEL_NOTICE } from "../../shared/communication/externalChannels";
import {
  EXTERNAL_FORWARD_CODE,
  EXTERNAL_FORWARD_CONFIRM,
  forwardDestinationLabel,
  forwardDestinations,
  forwardPath,
  forwardPreviewNotes,
  forwardPreviewPath,
  forwardRefusalText,
  forwardsOutside,
  type ForwardPreview,
} from "../../shared/communication/scheduling";
import type { Conversation, Message } from "./Workspace";
import { ScheduleSheet, type ScheduleValue } from "./ScheduleSheet";

export { ScheduleSheet, type ScheduleValue };

export { ScheduledMessages, ScheduledOverviewSheet, useScheduledMessages } from "./ScheduledList";

const companyPath = (company: string, path: string) => `/companies/${encodeURIComponent(company)}${path}`;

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
  // T052: the channel was shared outside after the list was read, and the
  // sender's yes to that; both belong to one chosen destination.
  const [refusedExternal, setRefusedExternal] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const external = forwardsOutside(destination, preview, refusedExternal);
  // One client ID per sheet: a retry after a lost answer is the same forward.
  const clientMessageId = useRef(Crypto.randomUUID()).current;
  const options = forwardDestinations(rooms, sourceConversationId).filter((room) =>
    label(room).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  function choose(room: Conversation) {
    setPreview(null);
    setError("");
    setRefusedExternal(false);
    setConfirmed(false);
    setDestination(room);
  }
  useEffect(() => {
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
          title={forwardDestinationLabel(label(room), room)}
          onPress={() => choose(room)}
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
      {external && preview?.allowed && (
        <>
          <Text accessibilityRole="alert" style={ui.error}>
            {EXTERNAL_CHANNEL_NOTICE}
          </Text>
          <Action
            selected={confirmed}
            title={confirmed ? `✓ ${EXTERNAL_FORWARD_CONFIRM}` : EXTERNAL_FORWARD_CONFIRM}
            accessibilityLabel={EXTERNAL_FORWARD_CONFIRM}
            onPress={() => setConfirmed((v) => !v)}
          />
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={ui.error}>
          {error}
        </Text>
      )}
      <Action
        primary
        busy={busy}
        title={destination ? `Forward to ${label(destination)}` : "Forward"}
        disabled={busy || !destination || !preview?.allowed || (external && !confirmed)}
        onPress={() => {
          if (!destination || !preview?.allowed || (external && !confirmed)) return;
          setBusy(true);
          setError("");
          client
            .request(companyPath(company, forwardPath(destination.id)), "POST", {
              clientMessageId,
              sourceConversationId,
              sourceMessageId: message.id,
              ...(external ? { confirmExternal: true } : {}),
            })
            .then(() => onForwarded(destination))
            .catch((e: Error) => {
              if (e instanceof NativeApiError && e.code === EXTERNAL_FORWARD_CODE) setRefusedExternal(true);
              setError(e instanceof NativeApiError && e.code === "forwarding_not_allowed" ? forwardRefusalText(e.code) : e.message);
            })
            .finally(() => setBusy(false));
        }}
      />
    </Sheet>
  );
}
