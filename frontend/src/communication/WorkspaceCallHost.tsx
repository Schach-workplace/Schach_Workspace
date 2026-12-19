import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Modal } from '../components/UI';
import { isCallEventKind } from '../../../shared/communication/events';
import { retryWhileBusy } from '../../../shared/communication/huddles';
import type { CallRecordingView } from '../../../shared/communication/callRecording';
import { CallEndedNotice } from './CallEndedNotice';
import type { CallConnection } from './CallRoom';
import { consentTitle, RecordingConsentContent } from './CallRecordingControls';
import { webCaptionApi } from './callCaptionsClient';
import { callMovedSource } from './callMoved';
import { joinWithRecordingConsent, recordingApi, type ConsentAnswer } from './callRecordingClient';
import { communicationRequest } from './api';
import type { CompanyRequest, PlacedConnection } from './joinCall';
import { acquireRealtime } from './realtime';

const MeetingCallRoom = lazy(() => import('./MeetingCallRoom'));
const lifecycleReports = { lifecycleReports: true };

export interface WorkspaceCallLaunch {
  company: string;
  userId: string;
  conversationId: string;
  groupCall?: boolean;
  connection: PlacedConnection;
  name: string;
}

interface WorkspaceCallHostValue {
  active: boolean;
  open: (call: WorkspaceCallLaunch) => boolean;
}

const WorkspaceCallContext = createContext<WorkspaceCallHostValue | null>(null);

export function useWorkspaceCallHost() {
  return useContext(WorkspaceCallContext);
}

type ActiveCall = WorkspaceCallLaunch & { scope: string };

/** The authenticated workspace owns a live call, independently of private chat reads. */
export function WorkspaceCallHostProvider({
  company,
  userId,
  accessEpoch,
  people,
  children,
}: {
  company: string;
  userId: string;
  accessEpoch?: number;
  people?: readonly { id: string; name: string }[];
  children: ReactNode;
}) {
  const scope = company && userId ? `${company}:${userId}:${accessEpoch ?? ''}` : '';
  const [call, setCall] = useState<ActiveCall | null>(null);
  const [ended, setEnded] = useState<{ scope: string; id: string } | null>(null);
  const [notice, setNotice] = useState<{ scope: string; message: string } | null>(null);
  const current = call?.scope === scope && scope ? call : null;
  const active = useRef(current);
  active.current = current;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  useLayoutEffect(() => {
    setCall((previous) => (previous?.scope === scope ? previous : null));
  }, [scope]);

  const open = useCallback(
    (next: WorkspaceCallLaunch) => {
      if (
        !scope ||
        scopeRef.current !== scope ||
        next.company !== company ||
        next.userId !== userId
      )
        return false;
      if (active.current) {
        // Two asynchronous join attempts can finish together. Release only an
        // unused, distinct reservation; never release the room already mounted.
        const held = active.current.connection;
        const reservationId = next.connection.participant?.reservationId;
        if (
          next.connection.call.id !== held.call.id &&
          reservationId &&
          next.connection.deviceId &&
          reservationId !== held.participant?.reservationId
        ) {
          void communicationRequest(
            company,
            `/calls/${encodeURIComponent(next.connection.call.id)}/participant`,
            {
              method: 'POST',
              body: {
                deviceId: next.connection.deviceId,
                reservationId,
                seq: 1,
                event: 'left',
                reason: 'user_left',
              },
            },
          ).catch(() => undefined);
        }
        return false;
      }
      const session = { ...next, scope };
      active.current = session;
      setNotice(null);
      setCall(session);
      return true;
    },
    [scope, company, userId],
  );

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 8000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const host = useMemo(() => ({ active: !!current, open }), [current, open]);
  return (
    <WorkspaceCallContext.Provider value={host}>
      {children}
      {current && (
        <HostedCall
          key={`${current.scope}:${current.connection.call.id}`}
          session={current}
          people={people}
          onClose={(result) => {
            if (active.current !== current) return;
            active.current = null;
            setCall(null);
            if (result === 'ended') setEnded({ scope, id: current.connection.call.id });
          }}
          onRefused={(error) => {
            if (
              scopeRef.current === current.scope &&
              (!active.current || active.current === current)
            )
              setNotice({
                scope,
                message: error instanceof Error ? error.message : 'The call could not be rejoined.',
              });
          }}
        />
      )}
      {ended?.scope === scope && <CallEndedNotice callId={ended.id} company={company} userId={userId} />}
      {notice?.scope === scope && (
        <p className="connect-call-ended-notice" role="alert">
          {notice.message}
        </p>
      )}
    </WorkspaceCallContext.Provider>
  );
}

function HostedCall({
  session,
  people,
  onClose,
  onRefused,
}: {
  session: ActiveCall;
  people?: readonly { id: string; name: string }[];
  onClose: (result?: 'ended') => void;
  onRefused: (error: unknown) => void;
}) {
  const { company, userId, conversationId, groupCall, name } = session;
  const [connection, setConnection] = useState(session.connection);
  const [revision, setRevision] = useState(0);
  const [consentView, setConsentView] = useState<CallRecordingView | null>(null);
  const consentReply = useRef<((answer: ConsentAnswer) => void) | null>(null);
  const live = useRef(true);
  // Call operations have the authenticated company/device scope, not the
  // chat generation that is invalidated whenever the document is hidden.
  const request = useCallback<CompanyRequest>(
    (path, body, method = body === undefined ? 'GET' : 'POST') =>
      communicationRequest(company, path, { method, body }),
    [company],
  );
  const recording = useMemo(() => recordingApi(company), [company]);
  const captions = useMemo(() => webCaptionApi(company), [company]);
  const moved = useMemo(() => callMovedSource(company, userId), [company, userId]);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      consentReply.current?.('dismissed');
      consentReply.current = null;
    };
  }, []);
  useEffect(() => {
    const bump = () => setRevision((value) => value + 1);
    const lease = acquireRealtime(company, userId);
    const off = lease?.connection.onHint((hint) => {
      if (
        hint.kind === 'refetch_required' ||
        (hint.kind === 'changed' &&
          isCallEventKind(hint.eventKind) &&
          hint.conversationId === conversationId)
      )
        bump();
    });
    const visibility = () => {
      if (document.visibilityState === 'visible') bump();
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      off?.();
      lease?.release();
    };
  }, [company, userId, conversationId]);

  const answerConsent = (answer: ConsentAnswer) => {
    consentReply.current?.(answer);
    consentReply.current = null;
    setConsentView(null);
  };
  function consent<T>(callId: string, join: () => Promise<T>) {
    return joinWithRecordingConsent(join, recording, callId, (view) => {
      if (!live.current) return Promise.resolve('dismissed');
      return new Promise<ConsentAnswer>((resolve) => {
        consentReply.current = resolve;
        setConsentView(view);
      });
    });
  }
  const callPath = `/calls/${encodeURIComponent(connection.call.id)}`;
  return (
    <>
      <Suspense
        fallback={
          <p className="connect-call-notice" role="status">
            Connecting to the call…
          </p>
        }
      >
        <MeetingCallRoom
          key={connection.token}
          connection={connection}
          request={request}
          company={company}
          conversationId={conversationId}
          groupCall={groupCall}
          name={name}
          userId={userId}
          onClose={onClose}
          onRefused={onRefused}
          joinBody={lifecycleReports}
          consent={consent}
          endCall={(call) =>
            request(`/calls/${encodeURIComponent(call.id)}/end`, { expectedVersion: call.version })
          }
          report={(id, body, options) =>
            communicationRequest(company, `/calls/${encodeURIComponent(id)}/participant`, {
              method: 'POST',
              body,
              keepalive: options?.keepalive,
            })
          }
          renew={(id, body) =>
            request<CallConnection>(`/calls/${encodeURIComponent(id)}/renew`, body)
          }
          moved={moved}
          rejoin={(grantId) =>
            connection.call.stage
              ? retryWhileBusy(() =>
                  request<CallConnection>(`${callPath}/token`, {
                    deviceId: connection.deviceId,
                    lifecycleReports: true,
                    stage: true,
                    ...(grantId ? { rejoinOf: grantId } : {}),
                  }),
                )
              : request<CallConnection>(`${callPath}/token`, {
                  deviceId: connection.deviceId,
                  lifecycleReports: true,
                })
          }
          onReplaced={(next) => setConnection((old) => ({ ...old, ...next }))}
          stage={
            connection.call.stage
              ? {
                  conversation: conversationId,
                  command: request,
                  revision,
                  nameOf: (id) => people?.find((p) => p.id === id)?.name ?? '',
                }
              : undefined
          }
          recording={{ api: recording, revision }}
          captions={{ company, revision }}
        />
      </Suspense>
      {consentView && (
        <Modal open title={consentTitle(consentView)} onClose={() => answerConsent('dismissed')}>
          <RecordingConsentContent joining onDecide={answerConsent} />
        </Modal>
      )}
    </>
  );
}
