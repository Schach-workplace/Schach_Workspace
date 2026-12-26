import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '../components/UI';
import { ConnectModal } from './ConnectModal';
import './MeetingAccess.css';
import { isCallEventKind } from '../../../shared/communication/events';
import type { MeetingCallKind, PrejoinDevices } from '../../../shared/communication/meetingLobby';
import type { CallRecordingView } from '../../../shared/communication/callRecording';
import { communicationRequest } from './api';
import { consentTitle, RecordingConsentContent } from './CallRecordingControls';
import { callMovedSource } from './callMoved';
import { joinWithRecordingConsent, recordingApi, type ConsentAnswer } from './callRecordingClient';
import { joinCall, type CompanyRequest, type PlacedConnection } from './joinCall';
import { MeetingPrejoin, type MeetingJoin } from './MeetingPrejoin';
import { acquireRealtime } from './realtime';
import { useWorkspaceCallHost } from './WorkspaceCallHost';

const MeetingCallRoom = lazy(() => import('./MeetingCallRoom'));
const lifecycleReports = { lifecycleReports: true };

export function MeetingJoinDialog({
  company, userId, conversationId, meetingId, occurrenceId, title, devices, onClose, onJoined, roomKind,
}: {
  company: string;
  userId: string;
  conversationId: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  devices?: PrejoinDevices;
  roomKind?: MeetingCallKind;
  onClose: () => void;
  onJoined?: () => void;
}) {
  const request = useCallback<CompanyRequest>(
    (path, body, method = body === undefined ? 'GET' : 'POST') => communicationRequest(company, path, { method, body }),
    [company],
  );
  const recording = useMemo(() => recordingApi(company), [company]);
  const moved = useMemo(() => callMovedSource(company, userId), [company, userId]);
  const callHost = useWorkspaceCallHost();
  const hostRef = useRef(callHost);
  hostRef.current = callHost;
  const hostActive = !!callHost?.active;
  const [connection, setConnection] = useState<PlacedConnection | null>(null);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [consentView, setConsentView] = useState<CallRecordingView | null>(null);
  const consentReply = useRef<((answer: ConsentAnswer) => void) | null>(null);
  const prejoinDismiss = useRef<(() => void) | null>(null);
  const live = useRef(true);
  const scope = `${company}:${userId}:${meetingId}:${occurrenceId}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      consentReply.current?.('dismissed');
    };
  }, []);
  useEffect(() => {
    if (hostActive && consentReply.current) {
      consentReply.current('dismissed');
      consentReply.current = null;
      setConsentView(null);
    }
  }, [hostActive]);

  useEffect(() => {
    if (!connection) return;
    const lease = acquireRealtime(company, userId);
    const off = lease?.connection.onHint((hint) => {
      if (hint.kind === 'refetch_required' ||
        (hint.kind === 'changed' && hint.conversationId === conversationId && isCallEventKind(hint.eventKind))) {
        setRevision((current) => current + 1);
      }
    });
    return () => { off?.(); lease?.release(); };
  }, [company, userId, conversationId, connection]);

  function consent<T>(callId: string, join: () => Promise<T>, current?: () => boolean) {
    return joinWithRecordingConsent(join, recording, callId, (view) => {
      if (!live.current || scopeRef.current !== scope || (current && !current())) return Promise.resolve('dismissed');
      return new Promise<ConsentAnswer>((resolve) => {
        consentReply.current = resolve;
        setConsentView(view);
      });
    });
  }
  function answerConsent(answer: ConsentAnswer) {
    consentReply.current?.(answer);
    consentReply.current = null;
    setConsentView(null);
  }
  function dismissPrejoin() {
    answerConsent('dismissed');
    if (prejoinDismiss.current) prejoinDismiss.current();
    else onClose();
  }
  async function join({ callId, audioOnly, warning, startMuted, moveHere }: MeetingJoin, prejoinCurrent: () => boolean) {
    const current = () => live.current && scopeRef.current === scope && prejoinCurrent();
    if (!current()) return false;
    if (hostRef.current?.active) throw new Error('Leave your current call before joining another meeting.');
    const granted = await consent(callId, () => {
      if (!current()) throw new Error('The meeting is no longer open in this workspace.');
      if (hostRef.current?.active) throw new Error('Leave your current call before joining another meeting.');
      return joinCall(request, userId, callId, current, lifecycleReports, moveHere);
    }, current);
    if (!current()) return false;
    const next = { ...granted, prejoin: { audioOnly, warning, ...(startMuted ? { startMuted: true } : {}) } };
    // The lobby belongs to a private view that is cleared when backgrounded.
    // The workspace owns the admitted call instead, including its media room.
    const host = hostRef.current;
    if (host) {
      if (!host.open({ company, userId, conversationId, connection: next, name: title })) {
        throw new Error('The workspace could not open this meeting. Leave any current call and try again.');
      }
      onJoined?.();
      onClose();
      return true;
    }
    setConnection(next);
    onJoined?.();
    return true;
  }

  return (
    <>
      {connection ? (
        <Suspense fallback={<Modal open title={title} onClose={onClose}><p role="status">Opening call…</p></Modal>}>
          <MeetingCallRoom
            connection={connection}
            request={request}
            company={company}
            name={title}
            userId={userId}
            onClose={onClose}
            onRefused={(error) => {
              setNotice(error instanceof Error ? error.message : 'The meeting could not be rejoined.');
              setConnection(null);
            }}
            joinBody={lifecycleReports}
            consent={consent}
            endCall={(call) => request(`/calls/${encodeURIComponent(call.id)}/end`, { expectedVersion: call.version })}
            report={(id, body, options) => communicationRequest(company, `/calls/${encodeURIComponent(id)}/participant`, {
              method: 'POST', body, keepalive: options?.keepalive,
            })}
            renew={(id, body) => request(`/calls/${encodeURIComponent(id)}/renew`, body)}
            moved={moved}
            recording={{ api: recording, revision }}
            captions={{ company, revision }}
          />
        </Suspense>
      ) : (
        <ConnectModal wide title={`Join · ${title}`} description="Check your devices and see how you’ll enter the meeting." onClose={dismissPrejoin}>
          {notice && <p className="notice" role="alert">{notice}</p>}
          {hostActive ? (
            <p role="status">Leave your current call before joining another meeting.</p>
          ) : (
            <MeetingPrejoin company={company} userId={userId} meetingId={meetingId} occurrenceId={occurrenceId}
              title={title} devices={devices} roomKind={roomKind} onJoined={join} onClose={onClose} dismissRef={prejoinDismiss} />
          )}
        </ConnectModal>
      )}
      {consentView && (
        <Modal open title={consentTitle(consentView)} onClose={() => answerConsent('dismissed')}>
          <RecordingConsentContent joining onDecide={answerConsent} />
        </Modal>
      )}
    </>
  );
}
