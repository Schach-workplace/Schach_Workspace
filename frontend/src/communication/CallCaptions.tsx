// T045: live captions on the call screen: the notice, each person's consent,
// the captions themselves and how they look, and the host's controls.
import { Button } from '@/components/ui/button';
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ALargeSmall, Captions, CaptionsOff } from 'lucide-react';
import { businessKey } from '../data/businessAttempts';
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
  type CaptionContrast,
  type CaptionDecision,
  type CaptionLine,
  type CaptionSize,
  type CaptionStatus,
} from '../../../shared/communication/callCaptions';
import { acquireRealtime } from './realtime';
import { useBriefly } from './CallOverlay';
import { loadCaptionDisplay, webCaptionApi } from './callCaptionsClient';

/** Captions support of a call screen (absent: the screen is as before). */
export interface CallCaptionsSupport {
  company: string;
  /** Bumped on call events (including call_captions_changed): refetch. */
  revision?: number;
}

export function useCaptionDisplay() {
  useEffect(() => void loadCaptionDisplay(), []);
  return useSyncExternalStore(captionDisplay.subscribe, captionDisplay.get);
}

/** The captions of one call, kept live from the server. */
export function useCallCaptions(callId: string, userId: string, support: CallCaptionsSupport | undefined) {
  const company = support?.company;
  const api = useMemo(() => (company ? webCaptionApi(company) : undefined), [company]);
  const [status, setStatus] = useState<CaptionStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const feed = useRef<CaptionFeed | undefined>(undefined);
  useEffect(() => {
    if (!api || !company) return;
    const current = new CaptionFeed((after) => api.status(callId, after));
    feed.current = current;
    const off = current.subscribe(setStatus);
    void current.refresh();
    const realtime = acquireRealtime(company, userId);
    const offCaption = realtime?.connection.onCaption?.((caption) => {
      if (caption.callId === callId) current.hint(caption.sequence);
    });
    return () => {
      feed.current = undefined;
      off();
      offCaption?.();
      realtime?.release();
      current.close();
      setStatus(null);
    };
  }, [api, company, callId, userId]);
  const revision = support?.revision;
  const seen = useRef(revision);
  useEffect(() => {
    if (seen.current === revision) return;
    seen.current = revision;
    void feed.current?.refresh();
  }, [revision]);
  const act = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true);
      setError('');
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
    },
    [],
  );
  const session = captionsActive(status?.session) ? status!.session : null;
  return {
    status,
    session,
    busy,
    error,
    start: (language: string) => act(() => api!.start(callId, businessKey(), language)),
    stop: () => act(() => api!.stop(callId, session!.id)),
    decide: (decision: CaptionDecision) => act(() => api!.decide(callId, session!.id, decision)),
  };
}

export type CallCaptionsState = ReturnType<typeof useCallCaptions>;

function Terms({ id, days, everyone }: { id: string; days: number; everyone?: boolean }) {
  return (
    <ul id={id} className="connect-recording-terms">
      {captionTerms(days, everyone).map((term) => (
        <li key={term}>{term}</li>
      ))}
    </ul>
  );
}

/** Size, contrast and announcements; native controls, so every key works. */
export function CaptionDisplaySettings() {
  const display = useCaptionDisplay();
  const id = useId();
  return (
    <fieldset className="connect-caption-settings">
      <legend>Caption display</legend>
      <label htmlFor={`${id}-size`}>Text size</label>
      <select
        id={`${id}-size`}
        value={display.size}
        onChange={(event) => captionDisplay.set({ size: event.target.value as CaptionSize })}
      >
        {CAPTION_SIZES.map((size) => (
          <option key={size} value={size}>
            {CAPTION_SIZE_LABELS[size]}
          </option>
        ))}
      </select>
      <label htmlFor={`${id}-contrast`}>Colors</label>
      <select
        id={`${id}-contrast`}
        value={display.contrast}
        onChange={(event) => captionDisplay.set({ contrast: event.target.value as CaptionContrast })}
      >
        {CAPTION_CONTRASTS.map((contrast) => (
          <option key={contrast} value={contrast}>
            {CAPTION_CONTRAST_LABELS[contrast]}
          </option>
        ))}
      </select>
      <label className="connect-caption-announce">
        <input
          type="checkbox"
          checked={display.announce}
          onChange={(event) => captionDisplay.set({ announce: event.target.checked })}
        />
        Read new captions aloud with my screen reader
      </label>
    </fieldset>
  );
}

/** The captions, newest at the bottom; scrolling up stays where the reader is. */
export function CaptionText({ lines, live }: { lines: CaptionLine[]; live: boolean }) {
  const display = useCaptionDisplay();
  const colors = CAPTION_COLORS[display.contrast];
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const last = lines.at(-1);
  useEffect(() => {
    if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [last?.id, last?.text, display.size]);
  return (
    <div
      ref={box}
      role="log"
      aria-label="Live captions"
      aria-live={display.announce ? 'polite' : 'off'}
      aria-relevant="additions"
      // Focusable so the keyboard can scroll it.
      tabIndex={0}
      className="connect-captions"
      style={{ background: colors.background, color: colors.text, fontSize: CAPTION_TEXT_SIZE[display.size] }}
      onScroll={(event) => {
        const view = event.currentTarget;
        follow.current = view.scrollHeight - view.scrollTop - view.clientHeight < 24;
      }}
    >
      {lines.map((line) => (
        <p key={line.id} lang={line.language || undefined}>
          <strong style={{ color: colors.speaker }}>{line.speakerName}: </strong>
          {line.text}
        </p>
      ))}
      {!lines.length && (
        <p>{live ? 'Captions are on. Nobody has said anything yet.' : 'Captions appear once you are connected.'}</p>
      )}
    </div>
  );
}

/** The notice, the consent question, the captions and their display settings. */
export function CallCaptionsPanel({ state, floating }: { state: CallCaptionsState; floating?: boolean }) {
  const titleId = useId();
  const termsId = useId();
  const display = useCaptionDisplay();
  const [settings, setSettings] = useState(false);
  const { session, status } = state;
  const brief = useBriefly(session ? captionBanner(session) : '');
  const gap = useBriefly(session?.gaps ? 'Some speech could not be captioned.' : '');
  if (!session) return null;
  const lines = status?.captions ?? [];
  const words = display.shown && (!floating || lines.length > 0);
  const size = floating ? 18 : 14;
  return (
    <div className="connect-call-recording">
      {(!floating || brief || !session.everyone) && <div className="connect-recording-banner connect-recording-pending">
        <span role="status">{captionBanner(session)}</span>
        {!session.everyone && session.myConsent === 'granted' && (
          <Button
            className="button button-secondary button-small"
            disabled={state.busy}
            onClick={() => void state.decide('declined')}
          >
            Stop captioning me
          </Button>
        )}
        {!session.everyone && session.myConsent === 'declined' && (
          <Button
            className="button button-secondary button-small"
            disabled={state.busy}
            onClick={() => void state.decide('granted')}
          >
            Caption me
          </Button>
        )}
      </div>}
      {floating && gap && (
        <p role="status" className="connect-recording-banner">Some speech could not be captioned.</p>
      )}
      {captionsNeedConsent(session) && (
        // Not modal: nobody has to answer to stay in the call.
        <section aria-labelledby={titleId} aria-describedby={termsId} className="connect-recording-consent">
          <h3 id={titleId}>Caption what you say?</h3>
          <Terms id={termsId} days={session.retentionDays} />
          <div className="connect-recording-actions">
            <Button className="button button-secondary" disabled={state.busy} onClick={() => void state.decide('declined')}>
              Do not caption me
            </Button>
            <Button className="button button-primary" disabled={state.busy} onClick={() => void state.decide('granted')}>
              Agree to captions
            </Button>
          </div>
        </section>
      )}
      {floating && settings && <CaptionDisplaySettings />}
      <div className="connect-caption-line">
      {words && <CaptionText lines={lines} live={!!status?.live} />}
      <div className="connect-caption-tools">
        <Button
          className="button button-secondary button-small"
          aria-pressed={display.shown}
          title={display.shown ? 'Hide captions' : 'Show captions'}
          onClick={() => captionDisplay.set({ shown: !display.shown })}
        >
          {display.shown ? <CaptionsOff size={size} aria-hidden="true" /> : <Captions size={size} aria-hidden="true" />}
          <span>{display.shown ? 'Hide captions' : 'Show captions'}</span>
        </Button>
        <Button
          className="button button-secondary button-small"
          aria-expanded={settings}
          title="Caption display"
          onClick={() => setSettings(!settings)}
        >
          {floating && <ALargeSmall size={size} aria-hidden="true" />}
          <span>Caption display</span>
        </Button>
        {!floating && session.gaps > 0 && <span className="connect-hint">Some speech could not be captioned.</span>}
      </div>
      </div>
      {!floating && settings && <CaptionDisplaySettings />}
    </div>
  );
}

/** The host's controls in the call footer. */
export function CallCaptionsActions({ state }: { state: CallCaptionsState }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [language, setLanguage] = useState('');
  const { status, session } = state;
  const languages = useMemo(
    () =>
      (status?.languages ?? [])
        .map((code) => ({ code, name: captionLanguageName(code) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [status?.languages],
  );
  return (
    <>
      {status?.canStart && status.available && !open && (
        <Button className="button button-secondary button-small" disabled={state.busy} onClick={() => setOpen(true)}>
          <Captions size={14} aria-hidden="true" />
          Turn on captions
        </Button>
      )}
      {status?.canStart && open && (
        <section aria-labelledby={`${id}-title`} aria-describedby={`${id}-terms`} className="connect-recording-consent">
          <h3 id={`${id}-title`}>Turn on live captions</h3>
          <Terms id={`${id}-terms`} days={90} everyone={status.everyone} />
          <p className="connect-hint">
            {status.everyone
              ? 'Everyone in the call is told. Only the host can turn captions off.'
              : 'Turning captions on means you agree for yourself. Everyone else is asked.'}
          </p>
          <label htmlFor={`${id}-language`}>Spoken language</label>
          <select id={`${id}-language`} value={language} onChange={(event) => setLanguage(event.target.value)}>
            <option value="">{captionLanguageName('')}</option>
            {languages.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
          <div className="connect-recording-actions">
            <Button className="button button-secondary" disabled={state.busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              className="button button-primary"
              disabled={state.busy}
              onClick={() => void state.start(language).then((started) => started && setOpen(false))}
            >
              {status.everyone ? 'Turn on' : 'Agree and turn on'}
            </Button>
          </div>
        </section>
      )}
      {session?.canStop && (
        <Button className="button button-secondary button-small" disabled={state.busy} onClick={() => void state.stop()}>
          <CaptionsOff size={14} aria-hidden="true" />
          Turn off captions
        </Button>
      )}
      {!!state.error && (
        <p role="alert" className="connect-error">
          {state.error}
        </p>
      )}
    </>
  );
}
