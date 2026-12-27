// T040 on web: the meeting chat, raised hands, reactions and polls of ONE
// meeting occurrence. Members open it from the calendar; an admitted guest
// sees it on the guest meeting page. The server decides everything (who is
// admitted, whether the meeting is live, who is a host); this panel shows
// its answer, polls the live view (meetingLivePollDelay: the server's pace,
// slower while a live socket is open, paused in a hidden tab, stopped after
// 401/404 or once the meeting is over) and, for members with a realtime
// socket, re-reads on "meeting_live" frames and shows reactions as they
// arrive. A host can remove a chat line.
// It never imports the member API client: the guest page uses it too, with a
// guest transport (MemberMeetingLivePanel wires the member one).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { BarChart3, MessageSquare } from 'lucide-react';
import {
  MEETING_REACTIONS,
  ReactionThrottle,
  MeetingDraftAttempt,
  handLabel,
  liveStateLabel,
  meetingChatProblem,
  meetingLiveErrorText,
  meetingPollProblem,
  meetingPollRequest,
  meetingLiveAccessEnded,
  meetingLivePollDelay,
  mergeChat,
  parseMeetingChatLine,
  parseMeetingLiveView,
  parseMeetingPoll,
  pollPercent,
  reactionFromFrame,
  visibleReactions,
  type MeetingChatLine,
  type MeetingLiveFrame,
  type MeetingLiveTransport,
  type MeetingLiveView,
  type MeetingReaction,
  meetingLiveRoutes,
} from '../../../shared/communication/meetingLive';
import { isForever } from '../../../shared/communication/policy';

type Target = Parameters<typeof meetingLiveRoutes>[0];

export interface MeetingLiveRealtime {
  onMeetingLive(listener: (frame: MeetingLiveFrame) => void): () => void;
  /** The socket's state ("open" when frames flow); optional for tests. */
  status?: string;
  onStatus?(listener: (status: string) => void): () => void;
}

function useDocumentHidden() {
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
  useEffect(() => {
    const update = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return hidden;
}

function codeOf(e: unknown): string {
  return e && typeof e === 'object' && 'code' in e ? String((e as { code: unknown }).code) : '';
}

function errorText(e: unknown, fallback: string) {
  const message = e instanceof Error && e.message ? e.message : fallback;
  return meetingLiveErrorText(codeOf(e), message);
}

interface MeetingLivePanelProps {
  transport: MeetingLiveTransport;
  target: Target;
  realtime?: MeetingLiveRealtime | null;
  viewerUserId?: string;
  now?: () => number;
  section?: 'all' | 'chat' | 'activity';
  showStatus?: boolean;
}

export function MeetingLivePanel(props: MeetingLivePanelProps) {
  const { target, viewerUserId } = props;
  const scope = target.kind === 'member' ? JSON.stringify([target.company, target.meeting, target.occurrence, viewerUserId]) : 'guest';
  return <MeetingLiveContent key={scope} {...props} />;
}

function MeetingLiveContent({
  transport,
  target,
  realtime,
  viewerUserId = '',
  now = () => Date.now(),
  section = 'all',
  showStatus = false,
}: MeetingLivePanelProps) {
  const routes = useRef(meetingLiveRoutes(target)).current;
  const occurrence = target.kind === 'member' ? target.occurrence : '';
  const [view, setView] = useState<MeetingLiveView | null>(null);
  const [chat, setChat] = useState<MeetingChatLine[]>([]);
  const [reactions, setReactions] = useState<MeetingReaction[]>([]);
  const [draft, setDraft] = useState('');
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState('');
  const [notice, setNotice] = useState('');
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState('');
  // The line a host asked to remove: removal waits for a second, explicit step.
  const [confirmRemove, setConfirmRemove] = useState('');
  const [stopped, setStopped] = useState(false);
  const [loading, setLoading] = useState(false);
  const [reads, setReads] = useState(0);
  const [socketOpen, setSocketOpen] = useState(false);
  const hidden = useDocumentHidden();
  const [, setTick] = useState(0);
  const cursors = useRef({ chat: 0, reaction: 0 });
  const throttle = useRef(new ReactionThrottle()).current;
  const chatAttempt = useRef(new MeetingDraftAttempt()).current;
  const pollAttempt = useRef(new MeetingDraftAttempt()).current;
  const operationInFlight = useRef(false);
  const readInFlight = useRef<number | null>(null);
  const readGeneration = useRef(0);
  const accessEnded = useRef(false);

  const load = useCallback(async () => {
    if (accessEnded.current || readInFlight.current !== null) return;
    const generation = readGeneration.current;
    readInFlight.current = generation;
    setLoading(true);
    try {
      const previous = cursors.current;
      const next = parseMeetingLiveView(await transport.get(routes.live(previous.chat, previous.reaction)));
      if (generation !== readGeneration.current) return;
      if (!next) throw new Error('The meeting could not be read.');
      if (next.chatMore && next.chatCursor <= previous.chat) throw new Error('Chat history could not advance. Retry.');
      cursors.current = { chat: Math.max(previous.chat, next.chatCursor), reaction: Math.max(previous.reaction, next.reactionCursor) };
      setView(next);
      setChat((current) => mergeChat(current, next.chat, next.removed));
      if (next.reactions.length) setReactions((current) => [...current, ...next.reactions].slice(-50));
      setLoadError('');
    } catch (e) {
      if (generation !== readGeneration.current) return;
      // 401/404: access ended (left, removed, meeting over): stop polling.
      if (meetingLiveAccessEnded(e)) {
        accessEnded.current = true;
        setStopped(true);
        setChat([]);
        setView(null);
        setReactions([]);
      }
      setLoadError(errorText(e, 'The meeting could not be read. Retry.'));
    } finally {
      if (generation === readGeneration.current) {
        readInFlight.current = null;
        setLoading(false);
        setReads((n) => n + 1);
      }
    }
  }, [transport, routes]);

  useEffect(() => {
    void load();
    return () => {
      readGeneration.current++;
      readInFlight.current = null;
    };
  }, [load]);

  // The socket's state: while it is open, frames trigger reads and polling
  // is only a slow safety net.
  useEffect(() => {
    if (!realtime) return setSocketOpen(false);
    setSocketOpen(realtime.status === 'open');
    return realtime.onStatus?.((status) => setSocketOpen(status === 'open'));
  }, [realtime]);

  // One timer at a time, re-armed after every read.
  useEffect(() => {
    if (reads === 0) return; // the first read is in flight
    const delay = meetingLivePollDelay(view, { stopped, hidden, socket: socketOpen });
    if (delay === null) return;
    const timer = window.setTimeout(() => void load(), delay);
    return () => window.clearTimeout(timer);
    // view is read through reads: every read re-arms the timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reads, stopped, hidden, socketOpen, load]);

  // Members: realtime frames re-read at once and carry reactions.
  useEffect(() => {
    if (!realtime || !occurrence) return;
    return realtime.onMeetingLive((frame) => {
      if (frame.occurrenceId !== occurrence) return;
      if (frame.event === 'reaction') {
        const r = reactionFromFrame(frame, viewerUserId, new Date(now()));
        if (r) setReactions((current) => [...current, r].slice(-50));
      } else void load();
    });
  }, [realtime, occurrence, viewerUserId, load, now]);

  // Reactions fade on their own.
  useEffect(() => {
    if (reactions.length === 0) return;
    const timer = window.setTimeout(() => setTick((t) => t + 1), 1000);
    return () => window.clearTimeout(timer);
  });

  async function act(key: string, run: () => Promise<unknown>) {
    if (operationInFlight.current || accessEnded.current) return;
    operationInFlight.current = true;
    setBusy(key);
    setNotice('');
    try {
      await run();
      await load();
    } catch (e) {
      setNotice(errorText(e, 'The change could not be saved. Retry.'));
    } finally {
      operationInFlight.current = false;
      setBusy('');
    }
  }

  async function send() {
    const problem = meetingChatProblem(draft);
    if (problem) return setNotice(problem);
    await act('send', async () => {
      const attempt = chatAttempt.begin(draft);
      const out = (await transport.post(routes.chat, { clientMessageId: attempt.id, body: draft })) as { message?: unknown };
      const line = parseMeetingChatLine(out?.message);
      if (!line) throw new Error('The sent message could not be read.');
      if (accessEnded.current) return;
      setChat((current) => mergeChat(current, [line]));
      if (chatAttempt.complete(attempt)) setDraft('');
    });
  }

  async function react(emoji: string) {
    if (!throttle.take()) return setNotice('Too many reactions. Wait a few seconds.');
    try {
      await transport.post(routes.reactions, { emoji });
      if (!realtime) void load();
    } catch (e) {
      setNotice(errorText(e, 'The reaction was not sent.'));
    }
  }

  async function createPoll() {
    const list = options.split('\n');
    const problem = meetingPollProblem(question, list);
    if (problem) return setNotice(problem);
    await act('poll', async () => {
      const body = meetingPollRequest('', question, list);
      const attempt = pollAttempt.begin(JSON.stringify(body));
      const out = (await transport.post(routes.polls, { ...body, retryKey: attempt.id })) as { poll?: unknown };
      if (!parseMeetingPoll(out?.poll)) throw new Error('The poll could not be read.');
      if (pollAttempt.complete(attempt)) {
        setQuestion('');
        setOptions('');
      }
    });
  }

  if (!view) {
    return (
      <div className="meeting-live" aria-busy="true">
        {loadError ? (
          <><p className="notice" role="alert">{loadError}</p>
            {!stopped && <Button disabled={loading} onClick={() => void load()}>Retry</Button>}
          </>
        ) : (
          <p>Loading the meeting…</p>
        )}
      </div>
    );
  }
  const canAct = view.live && view.admitted;
  const myHand = view.hands.find((h) => h.mine);
  const shown = visibleReactions(reactions, now());
  return (
    <div className="meeting-live" data-section={section}>
      <p className={section === 'chat' && !showStatus ? 'sr-only' : 'meeting-meta'} role="status">
        {liveStateLabel(view)}
        {view.canHost && view.live && (isForever(view.retentionDays) ? ' · Chat and polls are kept' : ` · Chat and polls are kept ${view.retentionDays} days, like the room's messages`)}
      </p>
      {(notice || loadError) && (
        <p className="notice" role="alert">
          {notice || loadError}
        </p>
      )}
      {section !== 'chat' && canAct && (
        <section aria-label="Reactions" className="meeting-reactions">
          {MEETING_REACTIONS.map((r) => (
            <Button key={r.emoji} variant="secondary" size="workspace" className="button button-secondary" aria-label={`React: ${r.name}`} onClick={() => void react(r.emoji)}>
              {r.emoji}
            </Button>
          ))}
          <ul aria-live="polite" aria-label="Recent reactions" className="meeting-reaction-stream">
            {shown.map((r) => (
              <li key={r.seq}>
                {r.emoji} {r.mine ? 'You' : r.guest ? `${r.name} (guest)` : r.name}
              </li>
            ))}
          </ul>
        </section>
      )}
      {section !== 'chat' && view.live && (
        <section aria-label="Raised hands" className="meeting-hands">
          <h3>Raised hands</h3>
          {canAct && (
            <Button
              className="button button-primary"
              disabled={!!busy}
              aria-pressed={!!myHand}
              onClick={() => void act('hand', () => transport.post(myHand ? routes.lower : routes.raise, {}))}
            >
              {myHand ? 'Lower my hand' : 'Raise hand'}
            </Button>
          )}
          {view.hands.length === 0 ? (
            <p>No hands raised.</p>
          ) : (
            <ol>
              {view.hands.map((h) => (
                <li key={h.participantKey ?? `${h.position}-${h.name}`}>
                  {handLabel(h)}
                  {view.canHost && h.participantKey && !h.mine && (
                    <Button
                      variant="secondary"
                      size="workspace"
                      className="button button-secondary"
                      disabled={!!busy}
                      aria-label={`Lower ${h.guest ? h.name + ' (guest)' : h.name}'s hand`}
                      onClick={() => void act('lower' + h.participantKey, () => transport.post(routes.lower, { participantKey: h.participantKey }))}
                    >
                      Lower
                    </Button>
                  )}
                </li>
              ))}
            </ol>
          )}
          {view.canHost && view.hands.length > 1 && (
            <Button variant="secondary" size="workspace" className="button button-secondary" disabled={!!busy} onClick={() => void act('lowerAll', () => transport.post(routes.lower, { all: true }))}>
              Lower all hands
            </Button>
          )}
        </section>
      )}
      {section !== 'chat' && <section aria-label="Polls" className="meeting-polls">
        <h3>Polls</h3>
        {view.polls.length === 0 && <p className="meeting-history-empty"><BarChart3 size={16} aria-hidden="true" /> No polls.</p>}
        {view.polls.map((p) => (
          <fieldset key={p.id} disabled={!canAct || p.state !== 'open' || !!busy}>
            <legend>
              {p.question} {p.state === 'closed' && '(closed)'}
            </legend>
            {p.options.map((option, i) => (
              <label key={option}>
                <input
                  type="radio"
                  name={`poll-${p.id}`}
                  checked={p.myChoice === i}
                  onChange={() => void act('vote' + p.id, () => transport.post(routes.vote(p.id), { choice: i }))}
                />
                {option} · {pollPercent(p, i)}% ({p.counts[i]})
              </label>
            ))}
            <small>
              {p.votes} of {p.audience} voted
            </small>
            {view.canHost && p.state === 'open' && (
              <Button variant="secondary" size="workspace" className="button button-secondary" onClick={() => void act('close' + p.id, () => transport.post(routes.close(p.id), {}))}>
                Close poll
              </Button>
            )}
          </fieldset>
        ))}
        {canAct && view.canHost && routes.polls && (
          <div className="meeting-poll-form">
            <label>
              Question
              <input value={question} maxLength={240} onChange={(e) => { pollAttempt.edit(); setQuestion(e.target.value); }} />
            </label>
            <label>
              Options (one per line)
              <textarea value={options} rows={3} onChange={(e) => { pollAttempt.edit(); setOptions(e.target.value); }} />
            </label>
            <Button className="button button-primary" disabled={!!busy} onClick={() => void createPoll()}>
              Start poll
            </Button>
          </div>
        )}
      </section>}
      {section !== 'activity' && <section aria-label="Meeting chat" className="meeting-chat">
        <h3 className={section === 'chat' ? 'sr-only' : undefined}>Meeting chat</h3>
        {chat.length === 0 ? (
          <p className="meeting-history-empty"><MessageSquare size={16} aria-hidden="true" /> No messages yet.</p>
        ) : (
          <ol aria-live="polite">
            {chat.map((l) => (
              <li key={l.id} className={l.mine ? 'mine' : undefined}>
                <strong>{l.mine ? 'You' : l.guest ? `${l.authorName} (guest)` : l.authorName || 'Member'}</strong>{' '}<span>{l.body}</span>
                {view.canHost && view.live && routes.removeLine(l.id) && confirmRemove !== l.id && (
                  <Button
                    variant="secondary"
                    size="workspace"
                    className="button button-secondary"
                    disabled={!!busy}
                    aria-label={`Remove message from ${l.mine ? 'you' : l.guest ? `${l.authorName} (guest)` : l.authorName || 'a member'}`}
                    onClick={() => setConfirmRemove(l.id)}
                  >
                    Remove
                  </Button>
                )}
                {view.canHost && view.live && routes.removeLine(l.id) && confirmRemove === l.id && (
                  <span role="group" aria-label="Confirm removal">
                    {' '}
                    Remove this message for everyone?{' '}
                    <Button
                      variant="secondary"
                      size="workspace"
                      className="button button-secondary"
                      disabled={!!busy}
                      onClick={() => {
                        setConfirmRemove('');
                        void act('remove' + l.id, () => transport.post(routes.removeLine(l.id), {}));
                      }}
                    >
                      Confirm remove
                    </Button>{' '}
                    <Button variant="secondary" size="workspace" className="button button-secondary" onClick={() => setConfirmRemove('')}>
                      Cancel
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
        {view.chatMore && !stopped && (
          <Button variant="outline" disabled={loading} onClick={() => void load()}>{loading ? 'Loading history…' : 'Load more messages'}</Button>
        )}
        {canAct && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <label>
              <span className={section === 'chat' ? 'sr-only' : undefined}>Message</span>
              <Textarea value={draft} rows={2} maxLength={2000} placeholder="Write a message…" onChange={(e) => { chatAttempt.edit(); setDraft(e.target.value); }}
                onKeyDown={(e) => {
                  // As in every other chat: Enter sends, Shift and Enter make a new line
                  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  if (!busy && draft.trim()) void send();
                }} />
            </label>
            <Button type="submit" className="button button-primary" disabled={!!busy || !draft.trim()}>
              Send
            </Button>
          </form>
        )}
      </section>}
    </div>
  );
}
