import { useEffect, useState } from 'react';

export function CallEndedNotice({ callId }: { callId: string }) {
  const [expired, setExpired] = useState('');
  useEffect(() => {
    if (!callId) return;
    const timeout = window.setTimeout(() => setExpired(callId), 6500);
    return () => window.clearTimeout(timeout);
  }, [callId]);
  const visible = !!callId && callId !== expired;
  return <p role="status" className={visible ? 'connect-call-ended-notice' : 'sr-only'}>{visible ? 'Call ended' : ''}</p>;
}
