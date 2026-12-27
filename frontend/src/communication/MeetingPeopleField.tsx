// Owner, 27 December 2026: who plans a meeting sees every colleague by name and can choose several.
import { useId, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MEETING_INVITE_LIMIT } from '../../../shared/communication/meetings';
import { initials } from '../components/UI';
import './MeetingPeopleField.css';

export interface MeetingPersonChoice {
  id: string;
  name: string;
  /** On the chosen person, where the job is not shown: "Amit Kumar · Buyer". */
  label?: string;
  /** The job. It tells two people apart and can be searched. */
  title?: string;
  /** Why this person cannot be chosen or taken off now. */
  fixed?: string;
}

export function MeetingPeopleField({
  label = 'People',
  hint,
  people,
  value,
  onChange,
  disabled = false,
  state = 'ready',
  onRetry,
  error,
  most = MEETING_INVITE_LIMIT,
  inputId,
}: {
  label?: string;
  hint?: string;
  people: readonly MeetingPersonChoice[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  state?: 'loading' | 'ready' | 'failed';
  onRetry?: () => void;
  error?: string;
  most?: number;
  inputId?: string;
}) {
  const own = useId();
  const id = inputId ?? own;
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const known = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = people.filter(({ name, title }) => {
    const text = `${name} ${title ?? ''}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
  const full = value.length >= most;
  const toggle = (person: string) => {
    if (value.includes(person)) onChange(value.filter((one) => one !== person));
    else if (!full) onChange([...value, person]);
  };
  const count = value.length === 0 ? 'Nobody chosen yet' : value.length === 1 ? '1 person chosen' : `${value.length} people chosen`;
  return (
    <fieldset className="meeting-people" aria-describedby={[error && `${id}-error`, `${id}-count`].filter(Boolean).join(' ')}>
      <legend>{label}</legend>
      {hint && <p className="meeting-people-hint">{hint}</p>}
      {value.length > 0 && (
        <ul className="meeting-people-chosen" aria-label="Chosen people">
          {value.map((one) => {
            const person = known.get(one);
            const name = person?.label ?? person?.name ?? (state === 'loading' ? 'Loading name…' : 'Former colleague');
            return (
              <li key={one}>
                <Button
                  type="button"
                  variant="outline"
                  disabled={disabled || !!person?.fixed}
                  aria-label={`Remove ${name}`}
                  onClick={() => {
                    toggle(one);
                    search.current?.focus();
                  }}
                >
                  {name}
                  <X aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="connect-modal-search">
        <Search aria-hidden="true" size={16} />
        <Input
          ref={search}
          id={id}
          data-field="people"
          type="search"
          autoComplete="off"
          aria-label="Find a colleague by name or job"
          aria-invalid={!!error || undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          placeholder="Find a colleague by name or job"
          value={query}
          disabled={disabled}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault(); // it must not send the form
            if (words.length && matches.length === 1 && !matches[0].fixed) {
              toggle(matches[0].id);
              setQuery('');
            }
          }}
        />
      </div>
      {error && <p id={`${id}-error`} className="meeting-field-error">{error}</p>}
      {matches.length > 0 ? (
        <ul className="meeting-people-list" aria-label="Colleagues" tabIndex={-1}>
          {matches.map((person) => {
            const chosen = value.includes(person.id);
            return (
              <li key={person.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={chosen}
                    disabled={disabled || !!person.fixed || (full && !chosen)}
                    onChange={() => toggle(person.id)}
                  />
                  <Avatar size="sm" aria-hidden="true"><AvatarFallback>{initials(person.name)}</AvatarFallback></Avatar>
                  <span className="meeting-people-words">
                    <span>{person.name}</span>
                    {(person.fixed || person.title) && <small>{person.fixed || person.title}</small>}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="connect-modal-empty" role="status">
          {state === 'loading' && !words.length ? 'Loading your colleagues…' : words.length ? `Nobody matches “${query.trim()}”.` : 'There are no other colleagues yet.'}
        </p>
      )}
      <p id={`${id}-count`} className="meeting-people-count" role="status">
        {count}
        {full ? `. A meeting can have at most ${most}.` : ''}
      </p>
      {state === 'failed' && (
        <Alert className="meeting-load-message">
          <AlertDescription>Not all colleagues could be loaded. The list may be incomplete.</AlertDescription>
          {onRetry && <Button type="button" variant="outline" onClick={onRetry}>Try again</Button>}
        </Alert>
      )}
    </fieldset>
  );
}
