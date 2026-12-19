import { Button } from '@/components/ui/button';
import * as Dialog from '@/components/ui/dialog';
import { Info, Phone, PhoneOff, Video } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { initials } from '@/components/UI';
import { CallEndedNotice } from './CallEndedNotice';
import { ApiError } from '../data/api';
import { isCallEventKind } from '../../../shared/communication/events';
import { browserCapabilities, browserPreflightMessage } from '../../../shared/communication/readiness';
import { communicationRequest } from './api';
import { acquireRealtime } from './realtime';
import { callMovedSource } from './callMoved';
import type { CallConnection, CallReport, CallSummary } from './CallRoom';
import { joinCall, type CompanyRequest, type PlacedConnection } from './joinCall';
import { useWebCallActive } from './callPresence';
import { useWorkspaceCallHost } from './WorkspaceCallHost';
import { startRingtone } from './ringtone';
import { registerWebDevice } from './webDevice';
import { webPrejoin } from './callPrejoin';
import { LOBBY_ANSWER_CODES } from '../../../shared/communication/meetingLobby';
import type { CallRecordingView } from '../../../shared/communication/callRecording';
import {
  joinWithRecordingConsent,
  recordingApi,
  RecordingDeclinedError,
  type ConsentAnswer,
} from './callRecordingClient';
import { consentTitle, RecordingConsentContent } from './CallRecordingControls';
import '../styles/connect-dialogs.css';
import './IncomingCall.css';

// The host is part of the shell; the media stack loads only once answered.
const CallRoom = lazy(() => import('./MeetingCallRoom'));

interface Invitation extends CallSummary {
  conversationId: string;
  callerName: string;
  conversationName?: string;
}

const POLL_MS = 3000;
// While the company socket (T015) is open, call hints trigger a poll at once
// and the timer is only the fallback for a missed hint.
const HINTED_POLL_MS = 15000;
const MAX_POLL_MS = 30000;
const AUTH_REFUSED = [401, 403];
// Answer/decline refusals that mean the invitation is gone (caller cancelled,
// call ended or missed, access changed): clear it instead of retrying.
const GONE = [403, 404, 409, 410];

// Shared browser preflight (T005): an insecure origin or a browser without
// getUserMedia cannot publish a microphone, so answering would only fail
// inside the room.
function canUseMicrophone() {
  return !browserPreflightMessage(browserCapabilities(), 'call');
}

const kindWord = (call: CallSummary) => (call.kind === 'video' ? 'video' : 'voice');

/**
 * Global incoming-call prompt for the browser (T008, C03). Mounted at the
 * workspace shell so it rings on every route while the tab is visible. It
 * polls the same eligibility contract as the native host (A08), polls at once
 * on any call event hint, and answers or declines through the existing token
 * and decline routes (A13). The v2 company socket (T015) delivers call hints
 * from every room the user belongs to; polling continues as the fallback.
 */
export default function IncomingCallHost({ company, userId }: { company: string; userId: string }) {
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [foreground, setForeground] = useState(document.visibilityState !== 'hidden');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ callId: string; message: string }>();
  const [announcement, setAnnouncement] = useState('');
  const [endedId, setEndedId] = useState('');
  const [connection, setConnection] = useState<{
    value: PlacedConnection;
    name: string;
    conversationId?: string;
    groupCall: boolean;
  }>();
  // T044: recording routes, the consent sheet of an answer, and a refetch
  // counter for the open call's recording status.
  const recordings = useMemo(() => recordingApi(company), [company]);
  const [consentAsk, setConsentAsk] = useState<{
    callId: string;
    invitation: Invitation;
    view: CallRecordingView;
    resolve: (answer: ConsentAnswer) => void;
  } | null>(null);
  const [recordingRevision, setRecordingRevision] = useState(0);
  const inMediaRoom = useWebCallActive();
  const callHost = useWorkspaceCallHost();
  const hostRef = useRef(callHost);
  hostRef.current = callHost;
  const hostActive = !!callHost?.active;
  const inCall = inMediaRoom || hostActive;
  const handled = useRef(new Set<string>());
  const acting = useRef(false);
  const alive = useRef(true);
  const scope = `${company}:${userId}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const answerButton = useRef<HTMLButtonElement>(null);
  const declineButton = useRef<HTMLButtonElement>(null);
  // The call whose consent sheet is open stays on screen, also while the tab
  // is hidden: its answer is under way and waits for this decision.
  const ring = hostActive ? undefined : consentAsk ? consentAsk.invitation : foreground && !inCall && !connection ? invitations[0] : undefined;
  const shown = useRef<Invitation | undefined>(undefined);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const roomOpen = useRef(false);
  // Session or membership refused: stop for this mount (the shell remounts
  // the host on a new company, user or access epoch).
  const denied = useRef(false);
  const microphone = canUseMicrophone();

  useEffect(() => {
    shown.current = ring;
  }, [ring]);
  useEffect(() => {
    roomOpen.current = !!connection || hostActive;
  }, [connection, hostActive]);
  const openAsk = useRef(consentAsk);
  useEffect(() => {
    openAsk.current = consentAsk;
  }, [consentAsk]);
  useEffect(() => {
    // A competing join can win while this answer waits at the recording gate.
    // Close that gate rather than leaving its promise waiting out of sight.
    if (hostActive) openAsk.current?.resolve('dismissed');
  }, [hostActive]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // Leaving the workspace answers nothing and leaves nothing waiting.
      openAsk.current?.resolve('dismissed');
    };
  }, []);
  useEffect(() => {
    const visibility = () => setForeground(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);

  useEffect(() => {
    if (!foreground || inCall || connection || denied.current) {
      setInvitations([]);
      return;
    }
    let current = true;
    let pending = false;
    let again = false;
    let delay = POLL_MS;
    let timer: ReturnType<typeof setInterval> | undefined;
    const abort = new AbortController();
    const realtime = acquireRealtime(company, userId);
    const base = () => (realtime?.connection.status === 'open' ? HINTED_POLL_MS : POLL_MS);
    const arm = (next: number) => {
      if (!current || (timer !== undefined && next === delay)) return;
      delay = next;
      clearInterval(timer);
      timer = setInterval(() => void poll(), delay);
    };
    const hint = (event: Event) => {
      const detail = (event as CustomEvent<{ company?: string; user?: string; kind?: string }>)
        .detail;
      if (detail?.company === company && detail.user === userId && isCallEventKind(detail.kind))
        void poll();
    };
    const offHint = realtime?.connection.onHint((h) => {
      if ((h.kind === 'changed' && isCallEventKind(h.eventKind)) || h.kind === 'refetch_required')
        void poll();
    });
    const offStatus = realtime?.connection.onStatus(() => arm(base()));
    const stop = () => {
      current = false;
      abort.abort();
      clearInterval(timer);
      timer = undefined;
      window.removeEventListener('schach-work-event', hint);
      offHint?.();
      offStatus?.();
      realtime?.release();
    };
    async function poll(): Promise<void> {
      if (!current || acting.current) return;
      if (pending) {
        // A hint during an in-flight poll may postdate its snapshot.
        again = true;
        return;
      }
      pending = true;
      again = false;
      try {
        const { calls } = await communicationRequest<{ calls: Invitation[] }>(
          company,
          '/calls/incoming',
          { signal: abort.signal },
        );
        if (!current || acting.current) return;
        const next = calls.filter((call) => !handled.current.has(call.id));
        const ringing = shown.current;
        if (ringing && !next.some((call) => call.id === ringing.id)) {
          // Cancelled, ended, missed or answered on another device before this
          // tab acted on it; the history row carries the precise outcome.
          setAnnouncement(
            `The ${kindWord(ringing)} call from ${ringing.callerName} stopped ringing.`,
          );
        }
        setInvitations(next);
        arm(base());
      } catch (e) {
        if (!current || (e as Error).name === 'AbortError') return;
        if (e instanceof ApiError && AUTH_REFUSED.includes(e.status)) {
          denied.current = true;
          stop();
          setInvitations([]);
          setAnnouncement('Incoming call alerts stopped. Reload the workspace to resume them.');
          return;
        }
        // Transient (network, 5xx, rate limit): keep a live ring, back off.
        arm(Math.min(delay * 2, MAX_POLL_MS));
      } finally {
        pending = false;
      }
      if (again && current) await poll();
    }
    window.addEventListener('schach-work-event', hint);
    arm(base());
    void poll();
    return stop;
  }, [company, userId, foreground, inCall, connection]);

  // T044: while a call is open, call events of its room refetch the
  // recording status (the invitation poll above is paused in a call).
  const inRoom = !!connection;
  const roomConversation = connection?.conversationId;
  useEffect(() => {
    if (!inRoom) return;
    const bump = () => setRecordingRevision((revision) => revision + 1);
    const realtime = acquireRealtime(company, userId);
    const offHint = realtime?.connection.onHint((h) => {
      if (h.kind === 'refetch_required') bump();
      else if (
        h.kind === 'changed' &&
        isCallEventKind(h.eventKind) &&
        (!roomConversation || h.conversationId === roomConversation)
      )
        bump();
    });
    const work = (event: Event) => {
      const detail = (event as CustomEvent<{ company?: string; user?: string; kind?: string }>).detail;
      if (detail?.company === company && detail.user === userId && isCallEventKind(detail.kind)) bump();
    };
    window.addEventListener('schach-work-event', work);
    return () => {
      window.removeEventListener('schach-work-event', work);
      offHint?.();
      realtime?.release();
    };
  }, [company, userId, inRoom, roomConversation]);

  // An answered call waiting for consent no longer rings.
  const ringingId = consentAsk ? undefined : ring?.id;
  useEffect(() => {
    if (!ringingId) return;
    return startRingtone();
  }, [ringingId]);

  const request: CompanyRequest = (path, body, method = body === undefined ? 'GET' : 'POST') => communicationRequest(company, path, { method, body });

  function settle(invitation: Invitation, message: string) {
    handled.current.add(invitation.id);
    setInvitations((current) => current.filter((call) => call.id !== invitation.id));
    setAnnouncement(message);
  }

  async function respond(invitation: Invitation, response: 'answer' | 'voice' | 'decline') {
    const current = () => alive.current && scopeRef.current === scope;
    if (!current() || acting.current || hostRef.current?.active) return;
    acting.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      if (response !== 'decline') {
        const voiceOnly = response === 'voice';
        // Accepting can join muted if microphone capture is unavailable.
        // A voice-only answer still joins the original call, but never needs camera permission.
        const check = await webPrejoin(voiceOnly ? 'audio' : invitation.kind, undefined, undefined, true);
        if (!check.ok) throw new Error(check.blocking);
        if (!current() || hostRef.current?.active) return;
        const deviceId = await registerWebDevice(userId);
        if (!current() || hostRef.current?.active) return;
        // T028: take the answer reservation first, so the person's other
        // devices stop ringing at once; then the join token on this device.
        await communicationRequest(company, `/calls/${encodeURIComponent(invitation.id)}/answer`, {
          method: 'POST',
          body: { deviceId, lifecycleReports: true },
        });
        // T042: in a meeting, where the server has the person (the main room
        // or a breakout room). T044: a recording waiting for this person's
        // consent is answered on the sheet first; declining keeps them out.
        const value = await joinWithRecordingConsent(
          () => {
            if (!current()) throw new Error('The call is no longer open in this workspace.');
            if (hostRef.current?.active) throw new Error('Leave your current call before answering another call.');
            return joinCall(request, userId, invitation.id, current, { lifecycleReports: true });
          },
          recordings,
          invitation.id,
          (view) =>
            new Promise<ConsentAnswer>((resolve) => setConsentAsk({ callId: invitation.id, invitation, view, resolve })),
        );
        if (!current()) return;
        handled.current.add(invitation.id);
        setInvitations((current) => current.filter((call) => call.id !== invitation.id));
        const next = {
          ...value,
          deviceId,
          prejoin: { audioOnly: voiceOnly || check.audioOnly, warning: check.warning, startMuted: check.startMuted },
        };
        const name = invitation.conversationName || invitation.callerName;
        const groupCall = !!invitation.conversationName;
        const host = hostRef.current;
        if (host) {
          if (host.open({ company, userId, conversationId: invitation.conversationId, connection: next, name, groupCall })) {
            roomOpen.current = true;
          } else {
            setAnnouncement('The workspace could not open this call. Leave any current call and try again.');
          }
        } else {
          setConnection({ value: next, name, conversationId: invitation.conversationId, groupCall });
        }
      } else {
        await communicationRequest(company, `/calls/${encodeURIComponent(invitation.id)}/decline`, {
          method: 'POST',
        });
        if (!current()) return;
        settle(invitation, `Declined ${kindWord(invitation)} call from ${invitation.callerName}.`);
      }
    } catch (e) {
      if (!current()) return;
      if (e instanceof RecordingDeclinedError) {
        settle(invitation, e.message);
      } else if (e instanceof ApiError && e.code === 'answered_elsewhere') {
        settle(invitation, `The call from ${invitation.callerName} was answered on another device.`);
      } else if (e instanceof ApiError && LOBBY_ANSWER_CODES.includes(e.code ?? '')) {
        // T038: a meeting's call; the server says why the person is not in yet.
        settle(invitation, e.message);
      } else if (e instanceof ApiError && GONE.includes(e.status) && e.code !== 'call_full') {
        // A full call (T041.03) is still on: it keeps ringing and says why.
        settle(invitation, `The call from ${invitation.callerName} is no longer available.`);
      } else {
        setFailure({
          callId: invitation.id,
          message: e instanceof Error ? e.message : 'Could not respond to the call.',
        });
      }
    } finally {
      if (current()) setConsentAsk(null);
      acting.current = false;
      if (current()) setBusy(false);
    }
  }

  const reportCall: CallReport = (callId, body, options) =>
    communicationRequest(company, `/calls/${encodeURIComponent(callId)}/participant`, {
      method: 'POST',
      body,
      keepalive: options?.keepalive,
    });
  const video = ring?.kind === 'video';
  return (
    <>
      <p role="status" aria-label="Incoming call announcements" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {connection && (
        <Suspense fallback={<p className="sr-only">Connecting to the call…</p>}>
          <CallRoom
            connection={connection.value}
            request={request}
            company={company}
            name={connection.name}
            userId={userId}
            conversationId={connection.conversationId}
            groupCall={connection.groupCall}
            onClose={(result) => {
              if (result === 'ended') setEndedId(connection.value.call.id);
              setConnection(undefined);
            }}
            report={reportCall}
            moved={callMovedSource(company, userId)}
            // T039: a fresh token for this device when the server refuses the
            // one in use (a host restricted the person after it was issued).
            // In a meeting, MeetingCallRoom asks for wherever the person is.
            rejoin={() =>
              communicationRequest<CallConnection>(company, `/calls/${encodeURIComponent(connection.value.call.id)}/token`, {
                method: 'POST',
                body: { deviceId: connection.value.deviceId, lifecycleReports: true },
              }).catch((e: unknown) => {
                // The call screen closes; the reason is announced here.
                if (alive.current) setAnnouncement(e instanceof Error ? e.message : 'The call could not be joined again.');
                throw e;
              })
            }
            renew={(id, body) =>
              communicationRequest<CallConnection>(company, `/calls/${encodeURIComponent(id)}/renew`, {
                method: 'POST',
                body,
              })
            }
            onRefused={(e) => setAnnouncement(e instanceof Error ? e.message : 'The call could not be joined again.')}
            joinBody={{ lifecycleReports: true }}
            recording={{ api: recordings, revision: recordingRevision }}
            captions={{ company, revision: recordingRevision }}
            endCall={(call) =>
              communicationRequest(company, `/calls/${encodeURIComponent(call.id)}/end`, {
                method: 'POST',
                body: { expectedVersion: call.version },
              })
            }
          />
        </Suspense>
      )}
      <CallEndedNotice callId={endedId} company={company} userId={userId} />
      {ring && (
        <Dialog.Dialog open onOpenChange={() => {}}>
          <Dialog.DialogPortal>
            <Dialog.DialogOverlay className="dialog-overlay connect-incoming-overlay" style={{ zIndex: 200 }} />
            <Dialog.DialogSurface
              role="alertdialog"
              className="dialog-content connect-incoming-call"
              style={{ zIndex: 201 }}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                restoreFocus.current = document.activeElement as HTMLElement | null;
                (microphone ? answerButton.current : declineButton.current)?.focus();
              }}
              onCloseAutoFocus={(event) => {
                // There is no trigger to return to: go back to where the user
                // was working, unless the answered call screen now owns focus.
                event.preventDefault();
                const previous = restoreFocus.current;
                restoreFocus.current = null;
                if (!roomOpen.current && previous?.isConnected) previous.focus();
              }}
              onEscapeKeyDown={(event) => {
                // Declining (which ends a DM for both sides) needs the button.
                event.preventDefault();
              }}
              onInteractOutside={(event) => event.preventDefault()}
            >
              <header className="connect-incoming-header">
                <div className="connect-incoming-brand">
                  <img src="/meeting-brand.webp" alt="Schach Engineers" />
                  <span aria-hidden="true">SCHACH<small>ENGINEERS</small></span>
                </div>
                <span className="connect-incoming-context">Workspace / Connect</span>
              </header>
              <div className="connect-incoming-stage">
                <Dialog.DialogTitle className="connect-incoming-title">
                  {video ? <Video size={16} aria-hidden="true" /> : <Phone size={16} aria-hidden="true" />}
                  Incoming {kindWord(ring)} call
                </Dialog.DialogTitle>
                <div className="connect-incoming-avatar" aria-hidden="true">
                  {initials(ring.callerName) || <Phone size={34} />}
                </div>
                <h3 className="connect-incoming-name">{ring.callerName}</h3>
                <Dialog.DialogDescription className="connect-incoming-description">
                  {ring.callerName} is calling
                  {ring.conversationName ? ` · ${ring.conversationName}` : ''}
                </Dialog.DialogDescription>
                {!microphone && (
                  <p className="connect-incoming-warning">
                    This browser can’t use the microphone here, so the call can’t be answered on this page.
                  </p>
                )}
                {failure?.callId === ring.id && (
                  <p role="alert" className="connect-incoming-warning">
                    {failure.message}
                  </p>
                )}
                {consentAsk?.callId === ring.id ? (
                  <section aria-labelledby="connect-incoming-recording" className="connect-recording-consent">
                    <h3 id="connect-incoming-recording">{consentTitle(consentAsk.view)}</h3>
                    <RecordingConsentContent joining onDecide={(decision) => consentAsk.resolve(decision)} />
                  </section>
                ) : (
                  <>
                    {video && microphone && (
                      <p className="connect-incoming-privacy">
                        <Info size={14} aria-hidden="true" />
                        Answer with voice only to keep your camera off.
                      </p>
                    )}
                    <div className="connect-incoming-actions">
                      <Button
                        ref={declineButton}
                        className="connect-incoming-button connect-incoming-decline"
                        disabled={busy}
                        onClick={() => void respond(ring, 'decline')}
                      >
                        <PhoneOff size={17} aria-hidden="true" />
                        Decline call
                      </Button>
                      <Button
                        ref={answerButton}
                        className="connect-incoming-button connect-incoming-answer"
                        disabled={busy || !microphone}
                        onClick={() => void respond(ring, 'answer')}
                      >
                        {video ? (
                          <Video size={17} aria-hidden="true" />
                        ) : (
                          <Phone size={17} aria-hidden="true" />
                        )}
                        {`Answer ${kindWord(ring)} call`}
                      </Button>
                      {video && (
                        <Button
                          className="connect-incoming-button connect-incoming-voice"
                          disabled={busy || !microphone}
                          onClick={() => void respond(ring, 'voice')}
                        >
                          <Phone size={17} aria-hidden="true" />
                          Answer with voice only
                        </Button>
                      )}
                    </div>
                    {busy && <p role="status" className="connect-incoming-privacy">Responding to call…</p>}
                  </>
                )}
              </div>
            </Dialog.DialogSurface>
          </Dialog.DialogPortal>
        </Dialog.Dialog>
      )}
    </>
  );
}
