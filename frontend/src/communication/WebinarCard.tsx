import { Button } from '@/components/ui/button';
import { useEffect, useRef, useState } from 'react';
import { CalendarClock, MessageCircleQuestion } from 'lucide-react';
import { businessKey } from '../data/businessAttempts';
import {
  normalizeWebinar,
  questionActions,
  questionStateLabel,
  webinarPath,
  webinarRegistration,
  type WebinarQuestion,
  type WebinarRegistration,
  type WebinarState,
} from '../../../shared/communication/stage';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

interface WebinarProps {
  conversation: string;
  command: Command;
  revision?: number;
  nameOf: (userId: string) => string;
  userId: string;
}

/** Questions are re-read this often while they are on screen. */
export const WEBINAR_REFRESH_MS = 15_000;

/** One webinar read per room, shared by the card and the question list. */
function useWebinar(conversation: string, command: Command, revision: number) {
  const [state, setState] = useState<WebinarState | null>(null);
  const alive = useRef(true);
  const sequence = useRef(0);
  async function load() {
    const current = ++sequence.current;
    try {
      const raw = await command<unknown>(webinarPath(conversation), undefined, 'GET');
      if (alive.current && current === sequence.current) setState(normalizeWebinar(raw));
    } catch {
      // An older server, or a room this person cannot read: show nothing.
      if (alive.current && current === sequence.current) setState(null);
    }
  }
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    void load();
  }, [conversation, revision]);
  return { state, load, alive };
}

/**
 * The moderated questions of the channel's webinar (T043.03). A question is
 * shown to its author and the hosts until a host shows it to everyone.
 */
export function WebinarQuestions({ conversation, command, revision = 0, nameOf, userId }: WebinarProps) {
  const { state, alive } = useWebinar(conversation, command, revision);
  const [questions, setQuestions] = useState<WebinarQuestion[]>([]);
  const [moderate, setModerate] = useState(false);
  const [body, setBody] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  // The same question keeps its key, so a retry never asks twice.
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const webinar = state?.webinar;
  const id = webinar?.id;
  const path = `${webinarPath(conversation)}/questions`;
  async function load() {
    try {
      const answer = await command<{ questions: WebinarQuestion[]; canModerate: boolean }>(path, undefined, 'GET');
      if (!alive.current) return;
      setQuestions(Array.isArray(answer?.questions) ? answer.questions : []);
      setModerate(answer?.canModerate === true);
    } catch {
      if (alive.current) setQuestions([]);
    }
  }
  useEffect(() => {
    if (!id) return;
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void load();
    }, WEBINAR_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [id, path, revision]);
  if (!webinar) return null;
  async function run(work: () => Promise<unknown>) {
    if (working) return;
    setWorking(true);
    setError('');
    try {
      await work();
      await load();
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setWorking(false);
    }
  }
  const ask = () =>
    run(async () => {
      const text = body.trim();
      if (attempt.current?.body !== text) attempt.current = { body: text, key: businessKey() };
      await command(path, { clientKey: attempt.current.key, body: text });
      attempt.current = null;
      if (alive.current) setBody('');
    });
  return (
    <div className="connect-webinar-questions">
      <h4>
        <MessageCircleQuestion size={14} aria-hidden="true" /> Questions
      </h4>
      <ul aria-label="Questions">
        {questions.map((question) => (
          <li key={question.id}>
            <span>
              {question.body}
              <span className="connect-hint">
                {' '}
                · {question.authorId === userId ? 'You' : nameOf(question.authorId) || 'Someone'} ·{' '}
                {questionStateLabel[question.state] ?? question.state}
              </span>
            </span>
            {moderate &&
              webinar.state === 'open' &&
              questionActions(question.state).map((choice) => (
                <Button
                  key={choice.state}
                  type="button"
                  className="button button-secondary button-small"
                  disabled={working}
                  aria-label={`${choice.label}: ${question.body}`}
                  onClick={() => void run(() => command(`${path}/${question.id}`, { state: choice.state }))}
                >
                  {choice.label}
                </Button>
              ))}
          </li>
        ))}
        {!questions.length && <li className="connect-hint">No questions yet.</li>}
      </ul>
      {webinar.state === 'open' && webinar.questionsOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (body.trim()) void ask();
          }}
        >
          <label>
            Ask a question
            <input value={body} maxLength={1000} onChange={(e) => setBody(e.target.value)} />
          </label>
          <Button type="submit" className="button button-secondary button-small" disabled={working || !body.trim()}>
            Send question
          </Button>
          <span className="connect-hint">The hosts see it first.</span>
        </form>
      )}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </div>
  );
}

function localInput(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * The channel's webinar (T043.03): what it is, registering, and for hosts
 * scheduling it, the private registration list and closing it.
 */
export default function WebinarCard({ conversation, command, revision = 0, nameOf, userId }: WebinarProps) {
  const { state, load, alive } = useWebinar(conversation, command, revision);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [planning, setPlanning] = useState(false);
  const [title, setTitle] = useState('');
  const [startsAt, setStartsAt] = useState(() => localInput(new Date(Date.now() + 24 * 3600 * 1000)));
  const [registrations, setRegistrations] = useState<WebinarRegistration[] | null>(null);
  useEffect(() => setRegistrations(null), [conversation, revision]);
  if (!state) return null;
  const path = webinarPath(conversation);
  const { webinar } = state;
  async function run(work: () => Promise<unknown>) {
    if (working) return;
    setWorking(true);
    setError('');
    try {
      await work();
      await load();
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setWorking(false);
    }
  }
  const open = webinar?.state === 'open';
  const registration = webinarRegistration(state);
  const starts = webinar ? new Date(webinar.startsAt) : null;
  const finish = (next: 'closed' | 'cancelled') =>
    run(() => command(path, { expectedVersion: webinar!.version, state: next }, 'PATCH'));
  return (
    <section className="connect-webinar" aria-label="Webinar">
      {webinar && (
        <>
          <div className="connect-huddle-head">
            <CalendarClock size={14} aria-hidden="true" />
            <strong>{webinar.title}</strong>
            <span className="connect-hint">
              {starts && !Number.isNaN(starts.getTime())
                ? starts.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
                : ''}
              {open ? '' : ` · ${webinar.state === 'cancelled' ? 'Cancelled' : 'Closed'}`}
            </span>
          </div>
          {!!webinar.description && <p className="connect-webinar-text">{webinar.description}</p>}
          {open && <p className="connect-hint">{registration.text}</p>}
          <div className="connect-call-actions">
            {registration.action === 'register' && (
              <>
                <label className="connect-hint">
                  Note for the hosts (optional)
                  <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
                </label>
                <Button
                  type="button"
                  className="button button-primary button-small"
                  disabled={working}
                  onClick={() => void run(() => command(`${path}/registration`, { note: note.trim() }))}
                >
                  Register
                </Button>
              </>
            )}
            {registration.action === 'withdraw' && (
              <Button
                type="button"
                className="button button-secondary button-small"
                disabled={working}
                onClick={() => void run(() => command(`${path}/registration`, undefined, 'DELETE'))}
              >
                Withdraw registration
              </Button>
            )}
            {state.canManage && (
              <Button
                type="button"
                className="button button-secondary button-small"
                disabled={working}
                aria-expanded={!!registrations}
                onClick={() =>
                  registrations
                    ? setRegistrations(null)
                    : void run(async () => {
                        const answer = await command<{ registrations: WebinarRegistration[] }>(`${path}/registrations`, undefined, 'GET');
                        if (alive.current) setRegistrations(answer.registrations ?? []);
                      })
                }
              >
                {`Registrations (${state.registrations ?? 0} of ${state.audienceCap ?? 0})`}
              </Button>
            )}
            {state.canManage && open && (
              <>
                <Button
                  type="button"
                  className="button button-secondary button-small"
                  disabled={working}
                  onClick={() =>
                    void run(() => command(path, { expectedVersion: webinar.version, questionsOpen: !webinar.questionsOpen }, 'PATCH'))
                  }
                >
                  {webinar.questionsOpen ? 'Stop new questions' : 'Allow questions'}
                </Button>
                <Button type="button" className="button button-secondary button-small" disabled={working} onClick={() => void finish('closed')}>
                  Close webinar
                </Button>
                <Button
                  type="button"
                  className="button button-secondary button-small connect-danger"
                  disabled={working}
                  onClick={() => {
                    if (window.confirm(`Cancel the webinar "${webinar.title}"?`)) void finish('cancelled');
                  }}
                >
                  Cancel webinar
                </Button>
              </>
            )}
          </div>
          {registrations && (
            <ul aria-label="Registrations">
              {registrations.map((entry) => (
                <li key={entry.userId}>
                  {entry.userId === userId ? 'You' : nameOf(entry.userId) || 'Someone'}
                  {!!entry.note && <span className="connect-hint"> · {entry.note}</span>}
                </li>
              ))}
              {!registrations.length && <li className="connect-hint">Nobody has registered yet.</li>}
            </ul>
          )}
          <WebinarQuestions conversation={conversation} command={command} revision={revision} nameOf={nameOf} userId={userId} />
        </>
      )}
      {state.canManage &&
        !open &&
        (planning ? (
          <form
            className="connect-huddle-manage"
            onSubmit={(e) => {
              e.preventDefault();
              const when = new Date(startsAt);
              if (!title.trim() || Number.isNaN(when.getTime())) return;
              void run(async () => {
                await command(path, { title: title.trim(), startsAt: when.toISOString() });
                if (alive.current) setPlanning(false);
              });
            }}
          >
            <label>
              Webinar title
              <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} autoFocus />
            </label>
            <label>
              Starts
              <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
            </label>
            <Button type="submit" className="button button-primary button-small" disabled={working || !title.trim()}>
              Schedule webinar
            </Button>
            <Button type="button" className="button button-secondary button-small" onClick={() => setPlanning(false)}>
              Not now
            </Button>
          </form>
        ) : (
          <Button type="button" className="button button-secondary button-small" onClick={() => setPlanning(true)}>
            Plan a webinar on this stage
          </Button>
        ))}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </section>
  );
}
