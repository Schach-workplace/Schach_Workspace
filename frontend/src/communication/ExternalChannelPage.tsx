import { webEnv } from '@/webEnv';
// T052: the external guest's page. An invitation link (`/#/external?invite=…`)
// opens it instead of the workspace. It never touches the member API client,
// store or session: every request goes through externalRequest with the guest
// cookie only. Opening the link accepts nothing; the guest reads what it
// agrees to and accepts or declines.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  EXTERNAL_NOTICE_VERSION,
  ExternalRequestError,
  externalBadge,
  externalConsentPoints,
  externalInviteFromHash,
  externalPaths,
  externalRequest,
  parseExternalInvitation,
  parseExternalMessages,
  parseExternalSession,
  type ExternalInvitation,
  type ExternalMessage,
  type ExternalSession,
} from '../../../shared/communication/externalChannels';
import '../styles/external-channel.css';

const API_BASE = (webEnv.VITE_API_URL ?? '').replace(/\/$/, '');
const PAGE = 50;
const MAX_LOADED = 200;
/** The socket is a hint; polling covers a blocked or closed one. */
const POLL_MS = 10_000;

type Phase = 'loading' | 'consent' | 'channel' | 'ended';
type Attachment = { id: string; name: string };

const errorText = (e: unknown) => (e instanceof ExternalRequestError ? e.message : 'Something went wrong. Retry.');
const dateText = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'long' });

async function sha256Hex(file: Blob) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default function ExternalChannelPage({
  fetchImpl = (...args: Parameters<typeof fetch>) => fetch(...args),
  apiBase = API_BASE,
}: {
  fetchImpl?: typeof fetch;
  apiBase?: string;
}) {
  // The default fetchImpl is a new function on every render; requests always
  // use the latest one without restarting the effects below.
  const fetcher = useRef(fetchImpl);
  fetcher.current = fetchImpl;
  // The token is read once and removed from the address bar at once, so it is
  // not kept in history, bookmarks or screenshots.
  const [invite] = useState(() => externalInviteFromHash(window.location.hash.replace(/^#external(?=\?|$)/, '#/external')));
  useEffect(() => {
    if (window.location.hash !== '#/external')
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/external`);
  }, []);
  const [phase, setPhase] = useState<Phase>('loading');
  const [offer, setOffer] = useState<ExternalInvitation | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [session, setSession] = useState<ExternalSession | null>(null);
  const [messages, setMessages] = useState<ExternalMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<Attachment[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const wanted = useRef(PAGE);
  const draftKey = useRef('');
  const end = useRef<HTMLDivElement>(null);

  const call = useCallback(
    <T,>(path: string, body?: unknown) =>
      externalRequest<T>(fetcher.current, apiBase, path, body === undefined ? {} : { method: 'POST', body }),
    [apiBase],
  );
  const finish = useCallback((message: string) => {
    setSession(null);
    setMessages([]);
    setFiles([]);
    setDraft('');
    setOffer(null);
    setError(message);
    setPhase('ended');
  }, []);
  /** A refused credential ends the page: nothing of the channel stays. */
  const failed = useCallback(
    (e: unknown) => {
      if (e instanceof ExternalRequestError && (e.status === 401 || e.code === 'invite_unavailable')) finish(e.message);
      else setError(errorText(e));
    },
    [finish],
  );

  const loadMessages = useCallback(async () => {
    const page = parseExternalMessages(await call<unknown>(externalPaths.messages(wanted.current)));
    setMessages(page.messages);
    setHasMore(page.hasMore);
  }, [call]);

  const openChannel = useCallback(async () => {
    const next = parseExternalSession(await call<unknown>(externalPaths.session));
    if (!next) throw new ExternalRequestError('The channel could not be loaded.', 0, 'invalid');
    await loadMessages();
    setSession(next);
    setPhase('channel');
  }, [call, loadMessages]);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!invite) {
      openChannel().catch((e: unknown) =>
        finish(
          e instanceof ExternalRequestError && e.code === 'external_session_ended'
            ? e.message
            : 'Open your invitation link to continue.',
        ),
      );
      return;
    }
    call<{ invitation?: unknown }>(externalPaths.invitation, { token: invite })
      .then((raw) => {
        const next = parseExternalInvitation(raw.invitation);
        if (!next) throw new ExternalRequestError('The invitation could not be read.', 0, 'invalid');
        setOffer(next);
        setPhase('consent');
      })
      .catch((e: unknown) => finish(errorText(e)));
  }, [invite, call, finish, openChannel]);

  useEffect(() => {
    if (phase !== 'channel') return;
    let stopped = false;
    const refresh = () => {
      openChannel().catch((e: unknown) => {
        if (!stopped) failed(e);
      });
    };
    const timer = window.setInterval(refresh, POLL_MS);
    let socket: WebSocket | null = null;
    try {
      const url = new URL(`${apiBase}/api${externalPaths.stream}`, window.location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(url);
      socket.onmessage = (event) => {
        // "changed" and "ended" are both answered by asking again.
        if (!stopped && !String(event.data).includes('"ready"')) refresh();
      };
    } catch {
      // Polling continues.
    }
    return () => {
      stopped = true;
      window.clearInterval(timer);
      socket?.close();
    };
  }, [phase, apiBase, openChannel, failed]);

  const newest = messages[messages.length - 1]?.id;
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [newest]);

  async function act(run: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await run();
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  }

  const accept = () =>
    act(async () => {
      await call(externalPaths.accept, { token: invite, accept: true, noticeVersion: EXTERNAL_NOTICE_VERSION });
      setOffer(null);
      await openChannel();
    });

  const attach = (file: File) =>
    act(async () => {
      const { id } = await call<{ id: string }>(externalPaths.media, {
        fileName: file.name,
        size: file.size,
        sha256: await sha256Hex(file),
      });
      await externalRequest(fetcher.current, apiBase, externalPaths.upload(id), { method: 'POST', raw: file });
      await call(externalPaths.finalize(id), {});
      setFiles((f) => [...f, { id, name: file.name }]);
    });

  const send = () =>
    act(async () => {
      const body = draft.trim() || files.map((f) => f.name).join(', ');
      if (!body) return;
      // The same key on a retry, so a lost answer never posts twice.
      draftKey.current ||= crypto.randomUUID();
      await call(externalPaths.send, { clientMessageId: draftKey.current, body, mediaIds: files.map((f) => f.id) });
      draftKey.current = '';
      setDraft('');
      setFiles([]);
      await loadMessages();
    });

  return (
    <main className="external-channel" aria-labelledby="external-channel-title">
      <header>
        <h1 id="external-channel-title">{session?.channel.channel ?? offer?.channel ?? 'Shared channel'}</h1>
        {session && (
          <p>
            {session.channel.company} · You are <strong>{session.channel.name}</strong>{' '}
            <Badge className="external-channel-badge">{externalBadge(session.channel)}</Badge> · Access until{' '}
            {dateText(session.channel.expiresAt)}
          </p>
        )}
      </header>
      {error && <p role="alert">{error}</p>}
      {phase === 'loading' && <p role="status">Loading…</p>}
      {phase === 'consent' && offer && (
        <section aria-label="Invitation">
          <p>
            <strong>{offer.invitedBy}</strong> from <strong>{offer.company}</strong> invites you to one channel.
          </p>
          <ul>
            {externalConsentPoints(offer, dateText(offer.expiresAt)).map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
          <label className="external-channel-agree">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            I have read this and want to join
          </label>
          <div className="external-channel-actions">
            <Button className="button button-primary" disabled={busy || !agreed} onClick={() => void accept()}>
              Accept and open the channel
            </Button>
            <Button
              className="button button-secondary"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await call(externalPaths.decline, { token: invite });
                  finish('You declined the invitation.');
                })
              }
            >
              Decline
            </Button>
          </div>
        </section>
      )}
      {phase === 'channel' && session && (
        <>
          <section aria-label="Messages" className="external-channel-messages">
            {hasMore && wanted.current < MAX_LOADED && (
              <Button
                className="button button-secondary"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    wanted.current = Math.min(MAX_LOADED, wanted.current + PAGE);
                    await loadMessages();
                  })
                }
              >
                Load older messages
              </Button>
            )}
            {hasMore && wanted.current >= MAX_LOADED && <p>Only the newest {MAX_LOADED} messages are shown here.</p>}
            {!messages.length && <p>No messages yet.</p>}
            <ol>
              {messages.map((m) => (
                <li key={m.id} className={m.author.kind === 'you' ? 'external-channel-own' : undefined}>
                  <p className="external-channel-meta">
                    <strong>{m.author.kind === 'you' ? 'You' : m.author.name || 'Member'}</strong>{' '}
                    {m.author.kind === 'external' && (
                      <Badge className="external-channel-badge">{externalBadge(m.author)}</Badge>
                    )}{' '}
                    <time dateTime={m.createdAt}>{new Date(m.createdAt).toLocaleString()}</time>
                    {m.revision > 1 && !m.removed && <small> edited</small>}
                  </p>
                  {m.replyToId && <small>↳ Reply</small>}
                  {m.removed ? (
                    <p className="external-channel-removed">Message removed</p>
                  ) : (
                    m.body && <p>{m.body}</p>
                  )}
                  {m.files.map((f) => (
                    <a key={f.id} href={`${apiBase}/api${externalPaths.download(f.id)}`} download={f.name}>
                      {f.name}
                    </a>
                  ))}
                  {!!m.unavailableFiles && (
                    <p className="external-channel-removed">
                      {m.unavailableFiles === 1 ? 'A file is' : `${m.unavailableFiles} files are`} no longer available
                    </p>
                  )}
                </li>
              ))}
            </ol>
            <div ref={end} />
          </section>
          {session.canPost ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <label htmlFor="external-channel-draft">Message</label>
              <Textarea
                id="external-channel-draft"
                value={draft}
                maxLength={10_000}
                onChange={(e) => {
                  setDraft(e.target.value);
                  draftKey.current = '';
                }}
              />
              {files.length > 0 && (
                <ul aria-label="Attached files">
                  {files.map((f) => (
                    <li key={f.id}>
                      {f.name}{' '}
                      <Button
                        type="button"
                        className="button button-secondary button-small"
                        aria-label={`Remove ${f.name}`}
                        onClick={() => {
                          draftKey.current = '';
                          setFiles((all) => all.filter((x) => x.id !== f.id));
                        }}
                      >
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="external-channel-actions">
                <Button type="submit" className="button button-primary" disabled={busy || (!draft.trim() && !files.length)}>
                  Send
                </Button>
                <label className="external-channel-file">
                  Attach a file{' '}
                  <input
                    type="file"
                    disabled={busy || files.length >= 10}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) {
                        draftKey.current = '';
                        void attach(file);
                      }
                    }}
                  />
                </label>
              </div>
            </form>
          ) : (
            <p>You can read this channel but not post in it.</p>
          )}
          <Button
            className="button button-secondary"
            disabled={busy}
            onClick={() => {
              if (window.confirm('Leave this channel? You cannot come back without a new invitation.'))
                void act(async () => {
                  await call(externalPaths.leave, {});
                  finish('You left the channel.');
                });
            }}
          >
            Leave channel
          </Button>
        </>
      )}
      {phase === 'ended' && <p>You can close this page.</p>}
    </main>
  );
}
