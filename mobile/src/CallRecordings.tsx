// T044: the room's call recordings. The server lists only what this person
// may see (the host and the people who consented); play goes through the
// authorized play route with the session's bearer header, never a public URL.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Box, Text } from "./GluestackUI";
import { Action } from "./ConnectUI";
import RecordingVideo from "./RecordingVideo";
import { client } from "./client";
import { acquireRealtime, type RealtimeLease } from "./realtime";
import { isCallEventKind } from "../../shared/communication/events";
import {
  RECORDING_AUDIENCE_TEXT,
  recordingDaysLeft,
  recordingKeptText,
  recordingLengthText,
  recordingFailureText,
  recordingStateLabel,
  type CallRecordingView,
} from "../../shared/communication/callRecording";
import { deleteRecording, listRecordingPage, recordingPlayUri } from "./callRecordingClient";
import { colors, metrics, space, typeScale } from "./mobileTheme";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const status = (error: unknown) => (error as { status?: unknown } | null)?.status;

function kindLabel(view: CallRecordingView) {
  if (view.mimeType?.startsWith("audio/")) return "Audio recording";
  if (view.mimeType?.startsWith("video/")) return "Video recording";
  return "Call recording";
}

function expiry(view: CallRecordingView) {
  const days = recordingDaysLeft(view);
  if (days === null) return "";
  if (days === 0) return "Deleted today";
  return `Deleted in ${days} ${days === 1 ? "day" : "days"}`;
}

function when(view: CallRecordingView) {
  const at = Date.parse(view.startedAt || view.requestedAt);
  return Number.isFinite(at)
    ? new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "";
}

interface RecordingListProps {
  company: string;
  /** The room, or null for every recording of the company (company admins). */
  conversationId: string | null;
  occurrenceId?: string;
  /** T046: open the meeting recaps of a recording's call (the server decides
   * whether there are any the viewer may read). */
  onRecap?: (callId: string) => void;
}

export default function CallRecordings(props: RecordingListProps) {
  const key = JSON.stringify([client.generation, props.company, props.conversationId, props.occurrenceId]);
  return <RecordingList key={key} {...props} />;
}

function RecordingList({ company, conversationId, occurrenceId, onRecap }: RecordingListProps) {
  const [rows, setRows] = useState<CallRecordingView[]>([]);
  const [nextCursor, setNextCursor] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [retryCursor, setRetryCursor] = useState("");
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState("");
  const [confirming, setConfirming] = useState("");
  const [busy, setBusy] = useState("");
  const sequence = useRef(0);
  const load = useCallback(async (cursor = "") => {
    if (!company || conversationId === "") return;
    const mine = ++sequence.current;
    const generation = client.generation;
    const valid = () => mine === sequence.current && generation === client.generation;
    setLoading(true);
    setLoadError("");
    setUnavailable(false);
    try {
      const next = await listRecordingPage(company, conversationId, cursor, occurrenceId);
      if (!valid()) return;
      setRows((previous) => cursor ? [...previous, ...next.recordings.filter((row) => !previous.some((old) => old.id === row.id))] : next.recordings);
      setNextCursor(next.nextCursor);
      if (!cursor) {
        setPlaying((id) => next.recordings.some((row) => row.id === id && row.canPlay) ? id : "");
        setConfirming("");
      }
    } catch (e) {
      if (!valid()) return;
      if ([401, 403, 404].includes(Number(status(e)))) {
        setRows([]);
        setNextCursor("");
        setPlaying("");
        setConfirming("");
        setUnavailable(true);
      } else {
        setLoadError(`Could not load recordings: ${message(e)}`);
        setRetryCursor(cursor);
      }
    } finally {
      if (valid()) setLoading(false);
    }
  }, [company, conversationId, occurrenceId]);
  useEffect(() => {
    void load();
    let lease: RealtimeLease | null = null;
    try {
      lease = acquireRealtime(company);
    } catch {
      lease = null;
    }
    const stop = lease?.connection.onHint((hint) => {
      if (hint.kind === "refetch_required" || ((conversationId === null || hint.conversationId === conversationId) && isCallEventKind(hint.eventKind)))
        void load();
    });
    return () => {
      sequence.current++;
      stop?.();
      lease?.release();
    };
  }, [company, conversationId, load]);
  const token = client.token;
  const headers = useMemo(() => ({ Authorization: "Bearer " + token }), [token]);

  async function remove(view: CallRecordingView) {
    if (busy) return;
    setBusy(view.id);
    setError("");
    try {
      await deleteRecording(company, view.id);
      if (playing === view.id) setPlaying("");
      setConfirming("");
    } catch (e) {
      setError(`Could not delete the recording: ${message(e)}`);
    } finally {
      setBusy("");
    }
    await load();
  }

  const explicit = conversationId === null || !!occurrenceId;
  if (!explicit && !rows.length && !error && !loadError) return null;
  return (
    <Box style={style.section}>
      <Text accessibilityRole="header" style={style.heading}>{conversationId === null ? "All call recordings" : "Call recordings"}</Text>
      <Text style={style.meta}>{RECORDING_AUDIENCE_TEXT} Deleted automatically after 90 days.</Text>
      {loading && <Text style={style.meta}>Loading recordings…</Text>}
      {!loading && unavailable && <Text style={style.meta}>Recordings are unavailable or your access has ended.</Text>}
      {!loading && !unavailable && !loadError && !rows.length && <Text style={style.meta}>No recordings are available.</Text>}
      {!!loadError && (
        <Box style={style.row}>
          <Text accessibilityRole="alert" style={style.error}>{loadError}{rows.length ? " Showing the last loaded results." : ""}</Text>
          <Action title="Retry" disabled={loading} onPress={() => void load(retryCursor)} />
        </Box>
      )}
      {!!error && (
        <Box style={style.row}>
          <Text accessibilityRole="alert" style={style.error}>{error}</Text>
          <Action title="Retry" onPress={() => void load()} />
        </Box>
      )}
      {rows.map((view) => {
        const label = kindLabel(view);
        const lower = label.toLocaleLowerCase();
        const left = expiry(view);
        const date = when(view);
        const place = view.meetingTitle || view.roomTitle || (conversationId === null ? "Direct call" : "");
        const notes = [recordingLengthText(view), recordingKeptText(view), view.access === "admin" ? "You can play this as a company admin" : ""].filter(Boolean);
        return (
          <Box key={view.id} style={style.row}>
            <Text style={style.title}>{place ? `${label} · ${place}` : label}</Text>
            <Text style={style.meta}>
              {[recordingStateLabel(view.state), date, left].filter(Boolean).join(" · ")}
            </Text>
            {notes.map((note) => <Text key={note} style={style.meta}>{note}</Text>)}
            {view.state === "failed" && <Text style={style.meta}>{recordingFailureText(view.reason)}</Text>}
            <Box style={style.actions}>
              {view.canPlay && (
                <Action
                  title={playing === view.id ? "Close player" : "Play"}
                  accessibilityLabel={playing === view.id ? `Close ${lower} player` : `Play ${lower}`}
                  onPress={() => setPlaying((current) => (current === view.id ? "" : view.id))}
                />
              )}
              {onRecap && !!view.callId && (
                <Action title="Recaps" accessibilityLabel={`Meeting recaps of this ${lower}`} onPress={() => onRecap(view.callId)} />
              )}
              {view.canDelete && confirming !== view.id && (
                <Action title="Delete" accessibilityLabel={`Delete ${lower}`} disabled={!!busy} onPress={() => setConfirming(view.id)} />
              )}
              {view.canDelete && confirming === view.id && (
                <>
                  <Action title="Confirm delete" primary disabled={!!busy} onPress={() => void remove(view)} />
                  <Action title="Cancel" disabled={!!busy} onPress={() => setConfirming("")} />
                </>
              )}
            </Box>
            {view.canPlay && playing === view.id && (
              <RecordingVideo uri={recordingPlayUri(company, view.id)} headers={headers} name={label} autoPlay />
            )}
          </Box>
        );
      })}
      {!!nextCursor && <Action title="Load more recordings" disabled={loading || !!busy} onPress={() => void load(nextCursor)} />}
    </Box>
  );
}

const style = {
  section: { gap: space.sm, paddingVertical: space.sm },
  heading: { color: colors.text, fontSize: typeScale.body, fontWeight: "700" },
  row: { gap: space.xs, padding: space.md, borderWidth: 1, borderColor: colors.border, borderRadius: metrics.radius, backgroundColor: colors.surface },
  title: { color: colors.text, fontSize: typeScale.support, fontWeight: "600" },
  meta: { color: colors.secondary, fontSize: typeScale.meta },
  error: { color: colors.error, fontSize: typeScale.support },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
} as const;
