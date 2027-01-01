// A guest link that is ready to send (owner, 26 December 2026). The person
// gets it right after the meeting is made, or with one press on the meeting,
// and does not have to come back and fill in a form. The URL exists only in
// the answer of the server: it is shown here and never stored.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Copy, Mail, MessageCircle, Share2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError, request } from '../data/api';
import {
  DEFAULT_GUEST_LINK_USES,
  MAX_GUEST_LINK_USES,
  guestErrorText,
  guestLinkPaths,
  guestLinkProblem,
  guestLinkShareable,
  parseGuestLinks,
  guestLinkRequest,
  parseIssuedGuestLink,
  type GuestLink,
  type IssuedGuestLink,
} from '../../../shared/communication/meetingGuests';
import './MeetingAccess.css';

/** The link with its ways to send it. `details` is the newest state of the link. */
export function GuestLinkBox({ issued, details = issued.link, title, boxRef, copyRef }: {
  issued: IssuedGuestLink;
  details?: GuestLink;
  title?: string;
  boxRef?: RefObject<HTMLDivElement | null>;
  copyRef?: RefObject<HTMLButtonElement | null>;
}) {
  const [status, setStatus] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const subject = title ? `Join the meeting "${title}"` : 'Join a Workspace meeting';
  const words = encodeURIComponent(`${subject}: ${issued.url}`);
  const left = details.maxUses - details.useCount;
  async function copy() {
    try {
      await navigator.clipboard.writeText(issued.url);
      setStatus('Link copied.');
    } catch {
      field.current?.focus();
      field.current?.select();
      setStatus('Link selected. Copy it with your keyboard.');
    }
  }
  async function share() {
    try {
      await navigator.share({ title: subject, url: issued.url });
      setStatus('Link shared.');
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      await copy();
    }
  }
  return (
    <div ref={boxRef} className="meeting-guests-issued">
      <p role="status">{status || 'Copy this link now. It’s shown only once.'}</p>
      <p>Works for {left} {left === 1 ? 'person' : 'people'}, until {new Date(details.expiresAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.</p>
      <div className="meeting-guest-copy">
        <Input ref={field} readOnly aria-label="Guest link" value={issued.url} onFocus={(e) => e.target.select()} />
        <Button ref={copyRef} type="button" variant="default" onClick={() => void copy()}>
          <Copy data-icon="inline-start" aria-hidden="true" />
          Copy link
        </Button>
        <Button asChild variant="outline">
          <a href={`https://wa.me/?text=${words}`} target="_blank" rel="noopener noreferrer">
            <MessageCircle data-icon="inline-start" aria-hidden="true" />
            WhatsApp
          </a>
        </Button>
        <Button asChild variant="outline">
          <a href={`mailto:?subject=${encodeURIComponent(subject)}&body=${words}`}>
            <Mail data-icon="inline-start" aria-hidden="true" />
            Email
          </a>
        </Button>
        {typeof navigator.share === 'function' && (
          <Button type="button" variant="outline" onClick={() => void share()}>
            <Share2 data-icon="inline-start" aria-hidden="true" />
            Share link
          </Button>
        )}
      </div>
    </div>
  );
}

/** Makes one link when it opens. A failure stays, with Try again: the meeting itself is there already. */
export function NewGuestLink({ company, meetingId, occurrenceId, title }: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  title?: string;
}) {
  const [issued, setIssued] = useState<IssuedGuestLink | null>(null);
  const [problem, setProblem] = useState('');
  const [uses, setUses] = useState(DEFAULT_GUEST_LINK_USES);
  const [making, setMaking] = useState(false);
  const [current, setCurrent] = useState<GuestLink | null>(null);
  const asked = useRef(false);
  const copyButton = useRef<HTMLButtonElement>(null);
  const make = useCallback(async () => {
    if (asked.current) return;
    const problem = guestLinkProblem(uses, '');
    if (problem) return setProblem(problem);
    asked.current = true;
    setMaking(true);
    setProblem('');
    try {
      const out = parseIssuedGuestLink(
        await request(guestLinkPaths.links(company, meetingId), {
          method: 'POST',
          body: guestLinkRequest({ occurrenceId, maxUses: uses, expiresInMinutes: null, label: '' }),
        }),
      );
      if (!out) throw new Error('The link could not be read.');
      setIssued(out);
      setCurrent(out.link);
    } catch (e) {
      asked.current = false;
      setProblem(e instanceof ApiError ? guestErrorText(e.code, e.message) : 'The guest link could not be made. Try again.');
    } finally {
      setMaking(false);
    }
  }, [company, meetingId, occurrenceId, uses]);
  useEffect(() => {
    if (!issued) return;
    let checking = false;
    const controller = new AbortController();
    async function check() {
      if (checking) return;
      checking = true;
      try {
        const raw = await request(guestLinkPaths.links(company, meetingId, occurrenceId), { signal: controller.signal });
        if (!controller.signal.aborted) {
          const link = parseGuestLinks(raw).find((item) => item.id === issued?.link.id);
          setCurrent(link && guestLinkShareable(link) ? link : null);
        }
      } catch {
        if (!controller.signal.aborted) setCurrent(null);
      } finally {
        checking = false;
      }
    }
    const timer = window.setInterval(() => void check(), 3000);
    const expiry = Date.parse(issued.link.expiresAt) - Date.now();
    const expire = expiry <= 2_147_483_647 ? window.setTimeout(() => {
      setCurrent(null);
      void check();
    }, Math.max(0, expiry)) : undefined;
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.clearTimeout(expire);
    };
  }, [issued, company, meetingId, occurrenceId]);
  useEffect(() => {
    if (issued) copyButton.current?.focus();
  }, [issued]);
  return (
    <div className="meeting-guests">
      <p className="meeting-meta">
        Send this link to people outside the company. They need no account, and you let each of them in.
      </p>
      {problem && <Alert variant="destructive"><AlertDescription>{problem}</AlertDescription></Alert>}
      {issued && current && guestLinkShareable(current) ? (
        <GuestLinkBox issued={issued} details={current} title={title} copyRef={copyButton} />
      ) : issued ? (
        <>
          <p role="status">This link is unavailable. Check guest links before sharing.</p>
          <Button variant="outline" onClick={() => { setIssued(null); asked.current = false; }}>Create another link</Button>
        </>
      ) : (
        <form onSubmit={(event) => { event.preventDefault(); void make(); }} noValidate>
          <label>
            Uses
            <Input type="number" min={1} max={MAX_GUEST_LINK_USES} value={uses} onChange={(event) => setUses(Number(event.target.value))} />
          </label>
          <p>Each guest uses the link when they ask to join. Meeting seats are counted separately.</p>
          <Button type="submit" disabled={making}>{making ? 'Creating…' : problem ? 'Try again' : 'Create guest link'}</Button>
        </form>
      )}
    </div>
  );
}
