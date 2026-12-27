// T039: host roles and moderation for one meeting occurrence, for members.
// Everyone who can read the meeting sees who hosts it and the people in it;
// the host and co-hosts get the controls the server allows them (it checks,
// audits and enforces every action). A person's own restrictions are shown
// with the one way out the server allows: they unmute or restart their video
// themselves (consent); nobody else can.
import { Button } from '@/components/ui/button';
import { useMeetingModeration } from './useMeetingModeration';
import {
  audioLockText,
  meetingActions,
  participantActions,
  roleLabel,
  type ModerationParticipant,
  type OfferedAction,
} from '../../../shared/communication/meetingModeration';
import { LISTENER_TEXT } from '../../../shared/communication/callPermissions';

type RunOptions = Parameters<ReturnType<typeof useMeetingModeration>['run']>[2];

function chips(p: ModerationParticipant) {
  const out: string[] = [];
  if (p.audioMuted) out.push('Muted');
  if (p.videoStopped) out.push('Video stopped');
  if (p.shareStopped) out.push('Screen share stopped');
  if (p.removed) out.push('Removed');
  if (p.inCall) out.push('In call');
  return out;
}

export function MeetingModerationPanel({
  company,
  meetingId,
  occurrenceId,
  userId = '',
  confirm = (text: string) => window.confirm(text),
  roomIdentities,
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  userId?: string;
  confirm?: (text: string) => boolean;
  /** In-call tools show only the current media room; the dock owns end/restore. */
  roomIdentities?: readonly string[];
}) {
  const { state, busy, notice, told, run } = useMeetingModeration(company, meetingId, occurrenceId, userId);

  function offer(o: OfferedAction, key: string, options: RunOptions = {}) {
    if (o.confirm && !confirm(o.confirm)) return;
    void run(key, o.action, options);
  }

  if (!state) {
    return notice ? (
      <p className="notice" role="alert">
        {notice}
      </p>
    ) : (
      <p>Loading meeting controls…</p>
    );
  }
  const me = state.me;
  const host = state.participants.find((p) => p.id === state.hostId);
  const participants = roomIdentities ? state.participants.filter((p) => p.inCall && p.identities.some((id) => roomIdentities.includes(id))) : state.participants;
  const actions = meetingActions(state).filter((o) => !roomIdentities || o.action !== 'end_for_all');
  return (
    <div className="meeting-moderation">
      {notice && (
        <p className="notice" role="alert">
          {notice}
        </p>
      )}
      {told && (
        <p className="notice" role="status">
          {told}
        </p>
      )}
      <p className="meeting-meta">
        {state.ended
          ? 'This meeting was ended for everyone.'
          : `Host: ${host?.name ?? 'unknown'}${state.hostAvailable ? '' : ' (no longer here)'}${state.locked ? ' · Locked' : ''}${
              state.audioLocked ? ` · ${audioLockText(state)}` : ''
            }`}
      </p>
      {me.removed ? (
        <p role="status">A host removed you from this meeting. You can join again only if a host lets you back in.</p>
      ) : !roomIdentities && (
        <section aria-label="My media">
          {me.listener && <p role="status">{LISTENER_TEXT}</p>}
          {me.audioMuted && !me.listener && (
            <p role="status">
              {me.unmuteRequested ? 'A host asks you to unmute.' : 'A host muted you.'}{' '}
              {me.canUnmute ? (
                <Button className="button button-primary" disabled={!!busy} onClick={() => void run('self-audio', 'unmute_self')}>
                  Unmute me
                </Button>
              ) : (
                <span>The host has not allowed participants to unmute.</span>
              )}
            </p>
          )}
          {me.videoStopped && !me.listener && (
            <p role="status">
              A host stopped your video.{' '}
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                disabled={!!busy}
                onClick={() => void run('self-video', 'start_video_self')}
              >
                Start my video
              </Button>
            </p>
          )}
          {me.shareStopped && !me.listener && <p role="status">A host stopped your screen share.</p>}
        </section>
      )}
      {actions.length > 0 && (
        <div className="meeting-guests-actions" aria-label="Meeting controls">
          {actions.map((o) => (
            <Button
              key={o.action}
              variant={o.action === 'end_for_all' ? 'destructive' : 'secondary'}
              size={o.action === 'end_for_all' ? 'default' : 'workspace'}
              className={o.action === 'end_for_all' ? 'meeting-end-action' : 'button button-secondary'}
              disabled={!!busy}
              onClick={() =>
                offer(o, o.action, {
                  ...(o.action === 'mute_all' ? { allowUnmute: state.allowUnmute } : {}),
                  ...(o.action === 'set_allow_unmute' ? { allowUnmute: !state.allowUnmute } : {}),
                  ...(o.action === 'lock' ? { locked: !state.locked } : {}),
                })
              }
            >
              {o.label}
            </Button>
          ))}
        </div>
      )}
      <section aria-labelledby="meeting-moderation-people">
        <h3 id="meeting-moderation-people">People</h3>
        {participants.length === 0 ? (
          <p>Nobody has joined yet.</p>
        ) : (
          <ul aria-label="Meeting participants">
            {participants.map((p) => {
              const role = roleLabel(p.role);
              const status = chips(p);
              const offered = participantActions(me, p, userId);
              return (
                <li key={p.kind + p.id} aria-label={[p.name, p.guest ? 'guest' : '', role, ...status].filter(Boolean).join(', ')}>
                  <span>
                    {p.name}
                    {p.guest && <span className="meeting-guest-badge">Guest</span>}
                    {role && <span className="meeting-guest-badge">{role}</span>}
                    {status.length > 0 && <span className="meeting-meta"> · {status.join(' · ')}</span>}
                  </span>
                  {offered.length > 0 && (
                    <span className="meeting-guests-actions">
                      {offered.map((o) => (
                        <Button
                          key={o.action}
                          variant="secondary"
                          size="workspace"
                          className="button button-secondary"
                          disabled={!!busy}
                          onClick={() => offer(o, o.action + p.id, { target: p })}
                        >
                          {o.label}
                        </Button>
                      ))}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
