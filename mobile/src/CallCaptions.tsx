// T045: live captions on the native call screen: the notice, each person's
// consent, the captions and how they look, and the host's controls. The same
// rules, words, sizes and colors as the web client.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { ScrollView } from "react-native";
import * as Crypto from "expo-crypto";
import { Box, Text } from "./GluestackUI";
import { Action } from "./ConnectUI";
import { acquireRealtime, type RealtimeLease } from "./realtime";
import { isCallEventKind } from "../../shared/communication/events";
import {
  CAPTION_COLORS,
  CAPTION_CONTRASTS,
  CAPTION_CONTRAST_LABELS,
  CAPTION_SIZES,
  CAPTION_SIZE_LABELS,
  CAPTION_TEXT_SIZE,
  CaptionFeed,
  captionBanner,
  captionDisplay,
  captionErrorText,
  captionLanguageName,
  captionTerms,
  captionsActive,
  captionsNeedConsent,
  type CaptionDecision,
  type CaptionLine,
  type CaptionStatus,
} from "../../shared/communication/callCaptions";
import { loadCaptionDisplay, nativeCaptionApi } from "./callCaptionsClient";
import { colors, metrics, space, typeScale } from "./mobileTheme";

export function useCaptionDisplay() {
  useEffect(() => void loadCaptionDisplay(), []);
  return useSyncExternalStore(captionDisplay.subscribe, captionDisplay.get, captionDisplay.get);
}

const next = <T,>(values: readonly T[], value: T) => values[(values.indexOf(value) + 1) % values.length];

/** The captions, newest at the bottom; scrolling up stays where the reader is. */
export function CaptionText({ lines, live }: { lines: CaptionLine[]; live: boolean }) {
  const display = useCaptionDisplay();
  const palette = CAPTION_COLORS[display.contrast];
  const fontSize = CAPTION_TEXT_SIZE[display.size];
  const text = { color: palette.text, fontSize, lineHeight: Math.round(fontSize * 1.4) };
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const follow = useRef(true);
  return (
    <ScrollView
      ref={scroll}
      accessibilityLabel="Live captions"
      style={[style.captions, { backgroundColor: palette.background }]}
      scrollEventThrottle={100}
      onScroll={({ nativeEvent: e }) => {
        follow.current = e.contentSize.height - e.contentOffset.y - e.layoutMeasurement.height < 24;
      }}
      onContentSizeChange={() => {
        if (follow.current) scroll.current?.scrollToEnd({ animated: false });
      }}
    >
      {lines.map((line, index) => (
        <Text
          key={line.id}
          accessible
          accessibilityLanguage={line.language || undefined}
          accessibilityLabel={`${line.speakerName}: ${line.text}`}
          // Only the newest line is a live region, so nothing is repeated.
          accessibilityLiveRegion={display.announce && index === lines.length - 1 ? "polite" : "none"}
          style={text}
        >
          <Text style={[text, { color: palette.speaker, fontWeight: "700" }]}>{line.speakerName}: </Text>
          {line.text}
        </Text>
      ))}
      {!lines.length && (
        <Text style={text}>
          {live ? "Waiting for someone who agreed to captions to speak…" : "Captions appear once you are connected."}
        </Text>
      )}
    </ScrollView>
  );
}

function Terms({ days }: { days: number }) {
  return (
    <>
      {captionTerms(days).map((term) => (
        <Text key={term} style={style.text}>{term}</Text>
      ))}
    </>
  );
}

/** The captions of one call, kept live from the server. */
export function useCallCaptions(company: string, callId: string, conversationId: string | undefined) {
  const api = useMemo(() => nativeCaptionApi(company), [company]);
  const [status, setStatus] = useState<CaptionStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const feed = useRef<CaptionFeed | undefined>(undefined);
  useEffect(() => {
    if (!company || !callId) return;
    const current = new CaptionFeed((after) => api.status(callId, after));
    feed.current = current;
    const off = current.subscribe(setStatus);
    void current.refresh();
    let lease: RealtimeLease | null = null;
    try {
      lease = acquireRealtime(company);
    } catch {
      lease = null;
    }
    const offCaption = lease?.connection.onCaption?.((caption) => {
      if (caption.callId === callId) current.hint(caption.sequence);
    });
    const offHint = lease?.connection.onHint((hint) => {
      const ours = !conversationId || !hint.conversationId || hint.conversationId === conversationId;
      if (hint.kind === "refetch_required" || (ours && isCallEventKind(hint.eventKind))) void current.refresh();
    });
    return () => {
      feed.current = undefined;
      off();
      offCaption?.();
      offHint?.();
      lease?.release();
      current.close();
      setStatus(null);
      setError("");
    };
  }, [api, company, callId, conversationId]);
  const act = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    const current = feed.current;
    try {
      await action();
      return true;
    } catch (e) {
      if (current && current === feed.current) setError(captionErrorText(e));
      return false;
    } finally {
      await current?.refresh();
      setBusy(false);
    }
  }, []);
  const session = captionsActive(status?.session) ? status!.session : null;
  return {
    status,
    session,
    busy,
    error,
    start: (language: string) => act(() => api.start(callId, Crypto.randomUUID(), language)),
    stop: () => act(() => api.stop(callId, session!.id)),
    decide: (decision: CaptionDecision) => act(() => api.decide(callId, session!.id, decision)),
  };
}

/** The panel (notice, consent, captions, display) and the host's controls of one call. */
export function useCallCaptionsPanel(company: string, callId: string, conversationId: string | undefined) {
  const state = useCallCaptions(company, callId, conversationId);
  const display = useCaptionDisplay();
  const [starting, setStarting] = useState(false);
  const [language, setLanguage] = useState("");
  const { session, status, busy } = state;
  const languages = useMemo(
    () =>
      ["", ...(status?.languages ?? [])]
        .map((code) => ({ code, name: captionLanguageName(code) }))
        .sort((a, b) => (a.code ? (b.code ? a.name.localeCompare(b.name) : 1) : -1)),
    [status?.languages],
  );
  const panel = session ? (
    <Box style={style.panel}>
      <Text accessibilityLiveRegion="polite" style={style.notice}>{captionBanner(session)}</Text>
      {captionsNeedConsent(session) && (
        <Box style={style.sheet}>
          <Text accessibilityRole="header" style={style.title}>Caption what you say?</Text>
          <Terms days={session.retentionDays} />
          <Box style={style.actions}>
            <Action title="Agree to captions" primary disabled={busy} onPress={() => void state.decide("granted")} />
            <Action title="Do not caption me" disabled={busy} onPress={() => void state.decide("declined")} />
          </Box>
        </Box>
      )}
      {display.shown && <CaptionText lines={status?.captions ?? []} live={!!status?.live} />}
      <Box style={style.actions}>
        {session.myConsent === "granted" && (
          <Action title="Stop captioning me" disabled={busy} onPress={() => void state.decide("declined")} />
        )}
        {session.myConsent === "declined" && (
          <Action title="Caption me" disabled={busy} onPress={() => void state.decide("granted")} />
        )}
        <Action
          title={display.shown ? "Hide captions" : "Show captions"}
          onPress={() => captionDisplay.set({ shown: !display.shown })}
        />
        {display.shown && (
          <>
            <Action
              title={`Size: ${CAPTION_SIZE_LABELS[display.size]}`}
              accessibilityLabel={`Caption text size: ${CAPTION_SIZE_LABELS[display.size]}. Changes to ${CAPTION_SIZE_LABELS[next(CAPTION_SIZES, display.size)]}`}
              onPress={() => captionDisplay.set({ size: next(CAPTION_SIZES, display.size) })}
            />
            <Action
              title={`Colors: ${CAPTION_CONTRAST_LABELS[display.contrast]}`}
              accessibilityLabel={`Caption colors: ${CAPTION_CONTRAST_LABELS[display.contrast]}. Changes to ${CAPTION_CONTRAST_LABELS[next(CAPTION_CONTRASTS, display.contrast)]}`}
              onPress={() => captionDisplay.set({ contrast: next(CAPTION_CONTRASTS, display.contrast) })}
            />
            <Action
              title={display.announce ? "Read aloud: on" : "Read aloud: off"}
              accessibilityLabel={`Read new captions aloud with my screen reader: ${display.announce ? "on" : "off"}`}
              onPress={() => captionDisplay.set({ announce: !display.announce })}
            />
          </>
        )}
      </Box>
      {session.gaps > 0 && <Text style={style.meta}>Some speech could not be captioned.</Text>}
    </Box>
  ) : null;
  const controls = (
    <>
      {!!state.error && (
        <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={style.error}>{state.error}</Text>
      )}
      {status?.canStart && status.available && !starting && (
        <Action title="Turn on captions" disabled={busy} onPress={() => setStarting(true)} />
      )}
      {status?.canStart && starting && (
        <Box style={style.sheet}>
          <Text accessibilityRole="header" style={style.title}>Turn on live captions</Text>
          <ScrollView style={style.terms}>
            <Terms days={90} />
            <Text style={style.text}>Turning captions on means you agree for yourself. Everyone else is asked.</Text>
          </ScrollView>
          <Text style={style.text}>Spoken language</Text>
          <ScrollView horizontal accessibilityRole="radiogroup" accessibilityLabel="Spoken language">
            {languages.map(({ code, name }) => (
              <Action
                key={code || "auto"}
                title={name}
                primary={code === language}
                accessibilityLabel={`${name}${code === language ? ", selected" : ""}`}
                onPress={() => setLanguage(code)}
              />
            ))}
          </ScrollView>
          <Box style={style.actions}>
            <Action
              title="Agree and turn on"
              primary
              disabled={busy}
              onPress={() => void state.start(language).then((started) => started && setStarting(false))}
            />
            <Action title="Cancel" disabled={busy} onPress={() => setStarting(false)} />
          </Box>
        </Box>
      )}
      {session?.canStop && <Action title="Turn off captions" disabled={busy} onPress={() => void state.stop()} />}
    </>
  );
  return { session, panel, controls };
}

const style = {
  panel: { marginHorizontal: space.lg, gap: space.sm },
  notice: { color: "#F1F3F0", fontSize: typeScale.support },
  captions: { maxHeight: 200, padding: space.md, borderRadius: metrics.radius },
  sheet: { padding: space.lg, gap: space.sm, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  title: { color: colors.text, fontSize: typeScale.title, fontWeight: "700" },
  text: { color: colors.secondary, fontSize: typeScale.support },
  terms: { maxHeight: 160 },
  meta: { color: "#F1F3F0", fontSize: typeScale.meta },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  error: { color: "#FFDAD3", textAlign: "center" },
} as const;
