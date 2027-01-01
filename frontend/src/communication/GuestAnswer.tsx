// The one part behind every quiet page of the guest: a badge, one sentence,
// what to do now. The seven answers and the waiting page are all this part.
import { useState, type ReactNode, type RefObject } from 'react';
import { RefreshCw, X, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GUEST_ANSWERS, guestEarlyText } from './GuestAnswers';
import type { GuestAnswerState } from './GuestSession';

export type GuestScreenAction = {
  label: string;
  icon?: LucideIcon;
  onClick: () => void;
  /** The one orange button of the page. */
  main?: boolean;
  busy?: boolean;
  expanded?: boolean;
  buttonRef?: RefObject<HTMLButtonElement | null>;
};

export function GuestScreen({
  icon: Icon,
  stop,
  waiting,
  title,
  text,
  error,
  children,
  actions,
}: {
  icon: LucideIcon;
  stop?: boolean;
  /** The bigger badge with rings around it. */
  waiting?: boolean;
  title: string;
  text?: ReactNode;
  error?: string;
  children?: ReactNode;
  actions: GuestScreenAction[];
}) {
  return (
    <section className={waiting ? 'guest-screen guest-meeting-lobby' : 'guest-screen'} data-waiting={waiting || undefined}>
      <span className="guest-badge" data-stop={stop || undefined} aria-hidden="true">
        {waiting && <><i /><i /><i /></>}
        <Icon />
      </span>
      <h1 id="guest-meeting-title" tabIndex={-1}>{title}</h1>
      {text && <p role="status">{text}</p>}
      {error && <p role="alert" className="guest-alert">{error}</p>}
      {children}
      <div className="guest-meeting-actions">
        {actions.map(({ label, icon: ActionIcon = X, onClick, main, busy, expanded, buttonRef }) => (
          <Button
            key={label}
            ref={buttonRef}
            className={main ? 'guest-button guest-button-main' : 'guest-button guest-button-line'}
            aria-busy={busy || undefined}
            aria-expanded={expanded}
            onClick={() => !busy && onClick()}
          >
            <ActionIcon aria-hidden="true" />
            <span>{label}</span>
          </Button>
        ))}
      </div>
    </section>
  );
}

export function GuestAnswer({ answer, startAt, error, busy }: { answer: GuestAnswerState; startAt?: string; error: string; busy: boolean }) {
  const [closing, setClosing] = useState(false);
  const page = GUEST_ANSWERS[answer.key];
  let text = page.text;
  if (answer.key === 'early' && startAt) text = guestEarlyText(startAt);
  if (answer.key === 'rejected' && answer.retry) text = 'You can ask one more time, or contact the person who sent you the link.';
  // A browser closes only a tab that a page opened itself.
  function close() {
    window.close();
    setClosing(true);
  }
  return (
    <GuestScreen
      icon={page.icon}
      stop={page.stop}
      title={page.title}
      text={text}
      error={error}
      actions={[
        ...(page.action && answer.retry && answer.retryAt === undefined ? [{ label: page.action, icon: RefreshCw, main: true, busy, onClick: answer.retry }] : []),
        { label: 'Close this page', onClick: close },
      ]}
    >
      {closing && <p role="status" className="guest-small">You can close this tab now.</p>}
    </GuestScreen>
  );
}
