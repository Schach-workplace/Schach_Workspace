// T040 on web: the meeting live panel for a member (the member API client and
// the shared realtime socket, whose "meeting_live" frames carry reactions).
import { useEffect, useMemo, useState } from 'react';
import { request } from '../data/api';
import { acquireRealtime } from './realtime';
import { MeetingLivePanel, type MeetingLiveRealtime } from './MeetingLivePanel';
import type { MeetingLiveTransport } from '../../../shared/communication/meetingLive';

export function MemberMeetingLivePanel({
  company,
  meetingId,
  occurrenceId,
  userId = '',
  section = 'all',
  showStatus = false,
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  userId?: string;
  section?: 'all' | 'chat' | 'activity';
  showStatus?: boolean;
}) {
  const transport = useMemo<MeetingLiveTransport>(
    () => ({ get: (path) => request<unknown>(path), post: (path, body) => request<unknown>(path, { method: 'POST', body }) }),
    [],
  );
  const target = useMemo(() => ({ kind: 'member' as const, company, meeting: meetingId, occurrence: occurrenceId }), [company, meetingId, occurrenceId]);
  const [realtime, setRealtime] = useState<MeetingLiveRealtime | null>(null);
  useEffect(() => {
    const lease = acquireRealtime(company, userId);
    setRealtime(lease?.connection ?? null);
    return () => lease?.release();
  }, [company, userId]);
  return <MeetingLivePanel key={occurrenceId} transport={transport} target={target} realtime={realtime} viewerUserId={userId} section={section} showStatus={showStatus} />;
}

