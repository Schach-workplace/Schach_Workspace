import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '../components/UI';
import { ConnectModal } from './ConnectModal';
import './MeetingAccess.css';
import { isCallEventKind } from '../../../shared/communication/events';
import type { PrejoinDevices } from '../../../shared/communication/meetingLobby';
import type { CallRecordingView } from '../../../shared/communication/callRecording';
import { communicationRequest } from './api';
import { consentTitle, RecordingConsentContent } from './CallRecordingControls';
import { callMovedSource } from './callMoved';
import { joinWithRecordingConsent, recordingApi, type ConsentAnswer } from './callRecordingClient';
import { joinCall, type CompanyRequest, type PlacedConnection } from './joinCall';
import { MeetingPrejoin, type MeetingJoin } from './MeetingPrejoin';
import { acquireRealtime } from './realtime';

const MeetingCallRoom = lazy(() => import('./MeetingCallRoom'));
const lifecycleReports = { lifecycleReports: true };

export function MeetingJoinDialog({
  company, userId, conversationId, meetingId, occurrenceId, title, devices, onClose, onJoined,
}: {
  company: string;
  userId: string;
  conversationId: string;
  meetingId: string;
  occurrenceId: string;
  title: string;
  devices?: PrejoinDevices;
  onClose: () => void;
  onJoined?: () => void;
}) {
  const request = useCallback<CompanyRequest>(
    (path, body, method = body === undefined ? 'GET' : 'POST') => communicationRequest(company, path, { method, body }),
    [company],
  );
  const recording = useMemo(() => recordingApi(company), [company]);
  const moved = useMemo(() => callMovedSource(company, userId), [company, userId]);
  const [connection, setConnection] = useState<PlacedConnection | null>(null);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [consentView, setConsentView] = useState<CallRecordingView | null>(null);
  const consentReply = useRef<((answer: ConsentAnswer) => void) | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      consentReply.current?.('dismissed');
    };
  }, []);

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

  function consent<T>(callId: string, join: () => Promise<T>) {
    return joinWithRecordingConsent(join, recording, callId, (view) => {
      if (!live.current) return Promise.resolve('dismissed');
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
  async function join({ callId, audioOnly, warning }: MeetingJoin) {
    const granted = await consent(callId, () => joinCall(request, userId, callId, () => live.current, lifecycleReports));
    if (!live.current) return;
    setConnection({ ...granted, prejoin: { audioOnly, warning } });
    onJoined?.();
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
        <ConnectModal wide title={`Join · ${title}`} description="Check your devices and see how you’ll enter the meeting." onClose={onClose}>
          {notice && <p className="notice" role="alert">{notice}</p>}
          <MeetingPrejoin company={company} meetingId={meetingId} occurrenceId={occurrenceId}
            title={title} devices={devices} onJoined={join} onClose={onClose} />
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
