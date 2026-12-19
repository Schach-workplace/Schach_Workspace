import { useEffect, useState } from 'react';
import { communicationRequest } from './api';
import type { CallSummary } from './CallRoom';

function endMessage(call: CallSummary, userId?: string) {
  if (call.endReason === 'busy') return 'User is busy';
  if (call.phase === 'declined') return 'Call declined';
  if (call.phase === 'failed') return 'Could not connect';
  if (call.phase === 'cancelled') return call.createdBy === userId ? 'Call cancelled' : 'Missed call';
  if (call.phase === 'missed' || call.state === 'missed') return call.createdBy === userId ? 'No answer' : 'Missed call';
  return 'Call ended';
}

export function CallEndedNotice({ callId, company, userId }: { callId: string; company?: string; userId?: string }) {
  const [expired, setExpired] = useState('');
  const [details, setDetails] = useState<{ callId: string; text: string }>();
  useEffect(() => {
    if (!callId) return;
    const timeout = window.setTimeout(() => setExpired(callId), 6500);
    return () => window.clearTimeout(timeout);
  }, [callId]);
  useEffect(() => {
    if (!callId || !company) return;
    const abort = new AbortController();
    void communicationRequest<{ call: CallSummary }>(company, `/calls/${encodeURIComponent(callId)}`, { signal: abort.signal })
      .then(({ call }) => {
        if (!abort.signal.aborted && call?.id === callId) setDetails({ callId, text: endMessage(call, userId) });
      }).catch(() => undefined);
    return () => abort.abort();
  }, [callId, company, userId]);
  const visible = !!callId && callId !== expired;
  return <p role="status" className={visible ? 'connect-call-ended-notice' : 'sr-only'}>{visible ? (details?.callId === callId ? details.text : 'Call ended') : ''}</p>;
}
