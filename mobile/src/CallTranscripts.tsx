// T045: the room's caption transcripts this person may read (the host and
// the people who agreed and joined), with corrections, withdrawal and
// deletion. Nothing is cached: the server re-checks access on every read.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TextInput } from "react-native";
import { Box, Text } from "./GluestackUI";
import { Action } from "./ConnectUI";
import { client } from "./client";
import { acquireRealtime, type RealtimeLease } from "./realtime";
import { isCallEventKind } from "../../shared/communication/events";
import { recordingDaysLeft } from "../../shared/communication/callRecording";
import {
  captionErrorText,
  captionTime,
  type CaptionApi,
  type CaptionSettings,
  type TranscriptLine,
  type TranscriptView,
} from "../../shared/communication/callCaptions";
import { nativeCaptionApi } from "./callCaptionsClient";
import { colors, metrics, space, typeScale } from "./mobileTheme";

const when = (view: TranscriptView) => {
  const at = Date.parse(view.startedAt);
  return Number.isFinite(at) ? new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
};

function expiry(view: TranscriptView) {
  const days = recordingDaysLeft(view);
  if (days === null) return "";
  return days ? `Deleted in ${days} ${days === 1 ? "day" : "days"}` : "Deleted today";
}

function Line({ line, onCorrect }: { line: TranscriptLine; onCorrect: (line: TranscriptLine, text: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (busy || !draft?.trim()) return;
    setBusy(true);
    if (await onCorrect(line, draft)) setDraft(null);
    setBusy(false);
  }
  return (
    <Box style={style.line}>
      <Text style={style.speaker}>{line.speakerName} · {captionTime(line.startMs)}</Text>
      {line.consentState === "withdrawn" ? (
        <Text style={style.meta}>Hidden: this person withdrew their consent.</Text>
      ) : draft === null ? (
        <Text accessibilityLanguage={line.language || undefined} style={style.text}>{line.text}</Text>
      ) : (
        <>
          <TextInput
            accessibilityLabel="Corrected text"
            autoFocus
            multiline
            maxLength={2000}
            value={draft}
            onChangeText={setDraft}
            style={style.input}
          />
          <Box style={style.actions}>
            <Action title="Save correction" primary disabled={busy || !draft.trim()} onPress={() => void save()} />
            <Action title="Cancel" disabled={busy} onPress={() => setDraft(null)} />
          </Box>
        </>
      )}
      {!!line.originalText && (
        <Text style={style.meta}>
          Corrected{line.editedByName ? ` by ${line.editedByName}` : ""}. Captured as: {line.originalText}
        </Text>
      )}
      {line.canCorrect && draft === null && (
        <Action
          title="Correct"
          accessibilityLabel={`Correct what ${line.speakerName} said at ${captionTime(line.startMs)}`}
          onPress={() => setDraft(line.text)}
        />
      )}
    </Box>
  );
}

function Transcript({ view, api, revision, onGone }: { view: TranscriptView; api: CaptionApi; revision: number; onGone: () => void }) {
  const [lines, setLines] = useState<TranscriptLine[] | null>(null);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<"" | "delete" | "withdraw">("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const mine = ++sequence.current;
    const generation = client.generation;
    const current = () => mine === sequence.current && generation === client.generation;
    try {
      const all: TranscriptLine[] = [];
      for (let after = 0; ; ) {
        const page = await api.transcript(view.id, after);
        if (!current()) return;
        all.push(...page.segments);
        if (page.next <= after) break;
        after = page.next;
      }
      setLines(all);
    } catch (e) {
      if (!current()) return;
      // Access may have ended: nothing read earlier stays on screen.
      setLines(null);
      setError(captionErrorText(e));
    }
  }, [api, view.id]);
  useEffect(() => {
    void load();
    return () => void sequence.current++;
  }, [load, revision]);
  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      onGone();
    } catch (e) {
      setError(captionErrorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function correct(line: TranscriptLine, text: string) {
    setError("");
    try {
      await api.correct(view.id, line, text);
      await load();
      return true;
    } catch (e) {
      await load();
      setError(captionErrorText(e));
      return false;
    }
  }
  return (
    <Box style={style.transcript}>
      {!!error && <Text accessibilityRole="alert" style={style.error}>{error}</Text>}
      {lines && (
        <>
          <Text style={style.meta}>
            Written by speech recognition, so it can be wrong.
            {!view.complete && " The last words are still being written."}
            {view.gaps > 0 && " Some speech could not be captioned and is missing here."}
          </Text>
          {lines.map((line) => <Line key={line.segmentId} line={line} onCorrect={correct} />)}
          {!lines.length && <Text style={style.text}>Nothing was captioned.</Text>}
        </>
      )}
      {!!confirm && (
        <Text accessibilityLiveRegion="polite" style={style.text}>
          {confirm === "delete"
            ? "Delete this transcript for everyone?"
            : "Withdraw? Your text is hidden from everyone for good, and you can no longer read this transcript."}
        </Text>
      )}
      <Box style={style.actions}>
        {confirm ? (
          <>
            <Action
              title={confirm === "delete" ? "Delete permanently" : "Withdraw consent"}
              primary
              disabled={busy}
              onPress={() => void act(() => (confirm === "delete" ? api.remove(view.id) : api.decide(view.callId, view.id, "declined")))}
            />
            <Action title="Keep" disabled={busy} onPress={() => setConfirm("")} />
          </>
        ) : (
          <>
            {view.canWithdraw && <Action title="Withdraw my consent" onPress={() => setConfirm("withdraw")} />}
            {view.canDelete && <Action title="Delete transcript" onPress={() => setConfirm("delete")} />}
          </>
        )}
      </Box>
    </Box>
  );
}

/** The company administrator's captions switch; nobody else sees it (403). */
function CompanySwitch({ api }: { api: CaptionApi }) {
  const [settings, setSettings] = useState<CaptionSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    api.settings().then((value) => alive && setSettings(value), () => undefined);
    return () => {
      alive = false;
    };
  }, [api]);
  if (!settings?.configured) return null;
  const toggle = () => {
    setBusy(true);
    setError("");
    api
      .saveSettings(!settings.enabled)
      .then(setSettings, (e) => setError(captionErrorText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Box style={style.row}>
      <Text style={style.text}>Live captions are {settings.enabled ? "allowed" : "off"} in this company.</Text>
      <Action title={settings.enabled ? "Turn off live captions for the company" : "Allow live captions in the company"} disabled={busy} onPress={toggle} />
      {!!error && <Text accessibilityRole="alert" style={style.error}>{error}</Text>}
    </Box>
  );
}

export default function CallTranscripts({ company, conversationId }: { company: string; conversationId: string }) {
  const api = useMemo(() => nativeCaptionApi(company), [company]);
  const [rows, setRows] = useState<TranscriptView[]>([]);
  const [open, setOpen] = useState("");
  const [revision, setRevision] = useState(0);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    if (!company || !conversationId) return;
    const mine = ++sequence.current;
    const generation = client.generation;
    // A server without captions (404) or a failed read shows nothing.
    const value = await api.transcripts(conversationId).catch(() => []);
    if (mine === sequence.current && generation === client.generation) setRows(value);
  }, [api, company, conversationId]);
  useEffect(() => {
    void load();
    let lease: RealtimeLease | null = null;
    try {
      lease = acquireRealtime(company);
    } catch {
      lease = null;
    }
    const stop = lease?.connection.onHint((hint) => {
      if (hint.kind === "refetch_required" || (hint.conversationId === conversationId && isCallEventKind(hint.eventKind))) {
        setRevision((value) => value + 1);
        void load();
      }
    });
    return () => {
      sequence.current++;
      stop?.();
      lease?.release();
    };
  }, [company, conversationId, load]);
  return (
    <Box style={style.section}>
      <CompanySwitch api={api} />
      {!!rows.length && (
        <>
          <Text accessibilityRole="header" style={style.heading}>Call transcripts</Text>
          <Text style={style.meta}>Private to the host and the people who agreed to captions.</Text>
        </>
      )}
      {rows.map((view) => (
        <Box key={view.id} style={style.row}>
          <Text style={style.text}>{[when(view), expiry(view)].filter(Boolean).join(" · ")}</Text>
          <Action
            title={open === view.id ? "Close" : "Open"}
            accessibilityLabel={`${open === view.id ? "Close" : "Open"} transcript from ${when(view)}`}
            onPress={() => setOpen(open === view.id ? "" : view.id)}
          />
          {open === view.id && (
            <Transcript
              view={view}
              api={api}
              revision={revision}
              onGone={() => {
                setOpen("");
                void load();
              }}
            />
          )}
        </Box>
      ))}
    </Box>
  );
}

const style = {
  section: { gap: space.sm },
  heading: { color: colors.text, fontSize: typeScale.body, fontWeight: "700" },
  row: { gap: space.xs, padding: space.md, borderWidth: 1, borderColor: colors.border, borderRadius: metrics.radius, backgroundColor: colors.surface },
  transcript: { gap: space.md, paddingTop: space.sm },
  line: { gap: space.xs },
  speaker: { color: colors.text, fontSize: typeScale.support, fontWeight: "700" },
  text: { color: colors.text, fontSize: typeScale.body },
  meta: { color: colors.secondary, fontSize: typeScale.meta },
  error: { color: colors.error, fontSize: typeScale.support },
  input: { color: colors.text, fontSize: typeScale.body, minHeight: 88, padding: space.sm, borderWidth: 1, borderColor: colors.border, borderRadius: metrics.radius, textAlignVertical: "top" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
} as const;
