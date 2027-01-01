import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Check, Search, X } from 'lucide-react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogSurface,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useDialogBack } from '../components/DialogHistory';
import { initials } from '../components/UI';
import './ConnectModal.css';

export function ConnectModal({
  title,
  description,
  onClose,
  showClose = true,
  wide,
  layer,
  fallbackFocus,
  closeFocus,
  footer,
  children,
}: {
  title: string;
  description: string;
  onClose: () => void;
  showClose?: boolean;
  wide?: boolean;
  layer?: number;
  fallbackFocus?: () => HTMLElement | null;
  closeFocus?: () => HTMLElement | null;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const opener = useRef<HTMLElement | null>(null);
  useDialogBack(true, onClose);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPortal>
        <DialogOverlay className="dialog-overlay" style={layer === undefined ? undefined : { zIndex: layer }} />
        <DialogSurface
          className={`dialog-content connect-modal${wide ? ' connect-modal-wide' : ''}`}
          style={layer === undefined ? undefined : { zIndex: layer + 1 }}
          onOpenAutoFocus={() => {
            const activeElement = document.activeElement;
            opener.current = activeElement instanceof HTMLElement ? activeElement : null;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = closeFocus?.() ?? opener.current;
            if (target?.isConnected) target.focus({ preventScroll: true });
            if (document.activeElement !== target) fallbackFocus?.()?.focus({ preventScroll: true });
          }}
        >
          <DialogHeader className="connect-modal-header">
            <div>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>{description}</DialogDescription>
            </div>
            {showClose && (
              <DialogClose asChild>
                <Button type="button" variant="ghost" size="icon" aria-label="Close dialog">
                  <X />
                </Button>
              </DialogClose>
            )}
          </DialogHeader>
          <div className="connect-modal-body">{children}</div>
          {footer && <DialogFooter className="connect-modal-footer">{footer}</DialogFooter>}
        </DialogSurface>
      </DialogPortal>
    </Dialog>
  );
}

export function ConnectCreateActions({
  selected,
  disabled,
  busy,
  children,
}: {
  selected: number;
  disabled: boolean;
  busy: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <span className="connect-modal-selection" role="status">
        {selected} {selected === 1 ? 'person' : 'people'} selected
      </span>
      <div className="connect-modal-actions">
        <DialogClose asChild>
          <Button type="button" variant="outline">Cancel</Button>
        </DialogClose>
        <Button type="submit" form="connect-create-form" variant="default" disabled={disabled}>
          {busy ? 'Creating…' : children}
        </Button>
      </div>
    </>
  );
}

const PEOPLE_PAGE = 6;

export function ConnectPeoplePicker({
  heading,
  hint,
  people,
  selected,
  onPick,
  disabled,
}: {
  heading: string;
  hint?: string;
  people: ReadonlyArray<{ id: string; name: string; title?: string }>;
  selected?: readonly string[];
  onPick: (id: string) => void;
  disabled: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PEOPLE_PAGE);
  const listEnd = useRef<HTMLLIElement>(null);
  const term = query.trim().toLocaleLowerCase();
  const matches = people.filter((person) => person.name.toLocaleLowerCase().includes(term));
  const hasMore = matches.length > limit;

  useEffect(() => {
    const end = listEnd.current;
    if (!end || !hasMore || disabled || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        setLimit((visible) => visible + PEOPLE_PAGE);
      },
      { root: end.closest('.connect-modal-body'), rootMargin: '0px 0px 72px 0px' },
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [limit, term, hasMore, disabled]);

  return (
    <section className="connect-picker" aria-labelledby={`${id}-heading`}>
      <div>
        <h3 id={`${id}-heading`}>{heading}</h3>
        {hint && <p className="connect-modal-hint">{hint}</p>}
      </div>
      <Field>
        <FieldLabel htmlFor={id} className="sr-only">Find a person</FieldLabel>
        <div className="connect-modal-search">
          <Search aria-hidden="true" size={16} />
          <Input id={id} type="search" placeholder="Find a person…" value={query} disabled={disabled}
            onChange={(event) => {
              setQuery(event.target.value);
              setLimit(PEOPLE_PAGE);
            }}
            onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
          />
        </div>
      </Field>
      {matches.length > 0 ? (
        <ul className="connect-picker-list">
          {matches.slice(0, limit).map((person) => {
            const pressed = selected?.includes(person.id);
            return (
              <li key={person.id}>
                <Button type="button" variant="ghost" className="connect-picker-row"
                  aria-label={person.name} aria-description={person.title || undefined} aria-pressed={pressed} disabled={disabled}
                  onClick={() => onPick(person.id)}
                >
                  <Avatar size="sm"><AvatarFallback>{initials(person.name)}</AvatarFallback></Avatar>
                  <span className="connect-picker-name">
                    {person.name}
                    {person.title && <small>{person.title}</small>}
                  </span>
                  {selected ? (
                    <span className="connect-picker-check" aria-hidden="true">
                      {pressed && <Check size={13} />}
                    </span>
                  ) : <ArrowRight aria-hidden="true" />}
                </Button>
              </li>
            );
          })}
          {hasMore && <li ref={listEnd} className="connect-picker-end" aria-hidden="true" />}
        </ul>
      ) : <p className="connect-modal-empty" role="status">No active people match your search.</p>}
    </section>
  );
}

export function toggleConnectMember(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((member) => member !== id) : [...ids, id];
}
