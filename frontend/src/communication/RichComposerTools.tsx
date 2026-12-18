import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement, type RefObject } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Bold,
  Code,
  Italic,
  Link,
  List,
  ListOrdered,
  Quote,
  Smile,
  SquareCode,
  Strikethrough,
} from 'lucide-react';
import {
  RICH_FORMAT_ACTIONS,
  applyRichFormat,
  ariaShortcut,
  insertAtSelection,
  richShortcut,
  shortcutLabel,
  type RichFormat,
} from '../../../shared/communication/richText';
import { COMPOSER_EMOJI, emojiGridMove, emojiLabel, type PickerGroup } from '../../../shared/communication/emoji';
import './RichComposerTools.css';

const ICONS: Record<RichFormat, typeof Bold> = {
  bold: Bold,
  italic: Italic,
  strike: Strikethrough,
  code: Code,
  link: Link,
  bullet: List,
  numbered: ListOrdered,
  quote: Quote,
  code_block: SquareCode,
};

function applePlatform() {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

/**
 * Connect 2.0 T021.02/T021.04: formatting and emoji tools for a textarea.
 * Returns handlers that apply a format or an emoji at the selection, keep
 * the selection after the change, and map keyboard shortcuts.
 */
export function useRichEditing(
  field: RefObject<HTMLTextAreaElement | null>,
  value: string,
  setValue: (next: string) => void,
) {
  function select(start: number, end: number) {
    requestAnimationFrame(() => {
      field.current?.focus({ preventScroll: true });
      field.current?.setSelectionRange(start, end);
    });
  }
  function format(kind: RichFormat) {
    const el = field.current;
    const result = applyRichFormat(value, el?.selectionStart ?? value.length, el?.selectionEnd ?? value.length, kind);
    setValue(result.body);
    select(result.start, result.end);
  }
  function insert(text: string) {
    const el = field.current;
    const result = insertAtSelection(value, el?.selectionStart ?? value.length, el?.selectionEnd ?? value.length, text);
    setValue(result.body);
    select(result.start, result.end);
  }
  /** Handles a formatting shortcut; returns true when the key was used. */
  function shortcut(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (event.nativeEvent.isComposing) return false;
    const kind = richShortcut(event);
    if (!kind) return false;
    event.preventDefault();
    format(kind);
    return true;
  }
  return { format, insert, shortcut };
}

/** A labeled toolbar with roving focus (arrow keys, Home, End). */
export function FormattingToolbar({
  onFormat,
  onEmojiPick,
  onEmojiEscape,
  disabled,
  formatting = true,
  label = 'Formatting',
}: {
  onFormat: (kind: RichFormat) => void;
  onEmojiPick?: (emoji: string) => void;
  onEmojiEscape?: () => void;
  disabled?: boolean;
  /** False when the server has not advertised rich text. */
  formatting?: boolean;
  label?: string;
}) {
  const apple = applePlatform();
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const actions = formatting ? RICH_FORMAT_ACTIONS : [];
  const count = actions.length + Number(!!onEmojiPick);
  function move(event: KeyboardEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.target as Node) || !count) return;
    const next =
      event.key === 'ArrowRight'
        ? (active + 1) % count
        : event.key === 'ArrowLeft'
          ? (active - 1 + count) % count
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? count - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    setActive(next);
    ref.current?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
  }
  return (
    <div ref={ref} className="connect-format-toolbar" role="toolbar" aria-label={label} onKeyDown={move}>
      {actions.map((action, index) => {
        const Icon = ICONS[action.kind];
        const keys = shortcutLabel(action.shortcut, apple);
        return (
          <button
            type="button"
            key={action.kind}
            className="connect-format-button"
            aria-label={`${action.label} (${keys})`}
            aria-keyshortcuts={ariaShortcut(action.shortcut)}
            title={`${action.label} (${keys})`}
            tabIndex={index === active ? 0 : -1}
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onFocus={() => setActive(index)}
            onClick={() => onFormat(action.kind)}
          >
            <Icon size={15} aria-hidden="true" />
          </button>
        );
      })}
      {onEmojiPick && (
        <EmojiControl onPick={onEmojiPick} onEscape={onEmojiEscape}>
          <button
            type="button"
            className="connect-format-button"
            aria-label="Insert emoji"
            title="Insert emoji"
            tabIndex={active === count - 1 ? 0 : -1}
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onFocus={() => setActive(count - 1)}
          >
            <Smile size={15} aria-hidden="true" />
          </button>
        </EmojiControl>
      )}
    </div>
  );
}

const COLUMNS = 8;
const ROW_HEIGHT = 36;
const RENDERED_ROWS = 10;

export function EmojiControl({
  children,
  onPick,
  onEscape,
}: {
  children: ReactElement;
  onPick: (emoji: string) => void;
  onEscape?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      {open && (
        <EmojiPicker
          onPick={(emoji) => {
            setOpen(false);
            onPick(emoji);
          }}
          onEscape={() => {
            setOpen(false);
            onEscape?.();
          }}
        />
      )}
    </Popover>
  );
}

function EmojiPicker({ onPick, onEscape }: { onPick: (emoji: string) => void; onEscape: () => void }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [active, setActive] = useState(0);
  const [topRow, setTopRow] = useState(0);
  const [catalog, setCatalog] = useState<readonly PickerGroup[]>(COMPOSER_EMOJI);
  const [loading, setLoading] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const id = useId();
  const selected = catalog.find((group) => group.group === category) ?? catalog[0];
  const needle = query.trim().toLocaleLowerCase();
  const items = needle
    ? catalog.flatMap(({ items }) => items.filter((item) =>
        item.name.toLocaleLowerCase().includes(needle) || item.emoji === needle,
      ))
    : selected.items;
  const rowCount = Math.ceil(items.length / COLUMNS);
  const start = Math.max(0, topRow - 1);
  const rows = new Set(
    Array.from({ length: Math.max(0, Math.min(RENDERED_ROWS, rowCount - start)) }, (_, index) => start + index),
  );
  // Keep the focused emoji mounted when someone wheels past its row.
  if (active < items.length) rows.add(Math.floor(active / COLUMNS));

  useEffect(() => {
    let live = true;
    void import('./emojiCatalog')
      .then(({ default: data }) => {
        if (live) setCatalog(data);
      })
      .catch(() => {
        // The built-in selection is available offline.
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, []);

  function resetGrid() {
    setActive(0);
    setTopRow(0);
    if (scroller.current) scroller.current.scrollTop = 0;
  }

  function focus(index: number) {
    const viewport = scroller.current;
    if (!viewport) return;
    const row = Math.floor(index / COLUMNS);
    const top = row * ROW_HEIGHT;
    if (top < viewport.scrollTop) viewport.scrollTop = top;
    else if (top + ROW_HEIGHT > viewport.scrollTop + viewport.clientHeight)
      viewport.scrollTop = top + ROW_HEIGHT - viewport.clientHeight;
    setActive(index);
    setTopRow(Math.floor(viewport.scrollTop / ROW_HEIGHT));
    const focusButton = () =>
      viewport.querySelector<HTMLButtonElement>(`[data-emoji-index="${index}"]`)?.focus({ preventScroll: true });
    if (viewport.querySelector(`[data-emoji-index="${index}"]`)) focusButton();
    else requestAnimationFrame(focusButton);
  }
  return (
    <PopoverContent
      className="connect-emoji-picker"
      side="top"
      align="start"
      sideOffset={10}
      collisionPadding={8}
      aria-label="Emoji"
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        if (!window.matchMedia?.('(pointer: coarse)').matches)
          search.current?.focus({ preventScroll: true });
      }}
      onEscapeKeyDown={(event) => {
        event.preventDefault();
        onEscape();
      }}
      onCloseAutoFocus={(event) => event.preventDefault()}
    >
      <label htmlFor={id} className="sr-only">
        Search emoji
      </label>
      <input
        id={id}
        ref={search}
        className="connect-emoji-search"
        placeholder="Search emoji"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          resetGrid();
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && items.length) {
            e.preventDefault();
            focus(0);
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            if (items.length) onPick(items[0].emoji);
          }
        }}
      />
      <select
        className="connect-emoji-category"
        aria-label="Emoji category"
        value={selected.group}
        onChange={(e) => {
          setCategory(e.target.value);
          setQuery('');
          resetGrid();
        }}
      >
        {catalog.map(({ group }) => <option key={group}>{group}</option>)}
      </select>
      <div
        ref={scroller}
        className="connect-emoji-scroll"
        role="group"
        aria-label={needle ? `Emoji matching ${query}` : selected.group}
        onScroll={(e) => setTopRow(Math.floor(e.currentTarget.scrollTop / ROW_HEIGHT))}
        onKeyDown={(e) => {
          const next = emojiGridMove(active, items.length, COLUMNS, e.key);
          if (next === null) return;
          e.preventDefault();
          focus(next);
        }}
      >
        <div className="connect-emoji-grid" style={{ height: rowCount * ROW_HEIGHT, gridAutoRows: ROW_HEIGHT }}>
          {[...rows].sort((a, b) => a - b).map((row) =>
            items.slice(row * COLUMNS, (row + 1) * COLUMNS).map((item, column) => {
              const index = row * COLUMNS + column;
              return (
                <button
                  type="button"
                  key={item.emoji}
                  className="connect-emoji"
                  aria-label={emojiLabel(item)}
                  title={item.name}
                  data-emoji-index={index}
                  style={{ gridRow: row + 1, gridColumn: column + 1 }}
                  tabIndex={index === active ? 0 : -1}
                  onFocus={() => setActive(index)}
                  onClick={() => onPick(item.emoji)}
                >
                  <span aria-hidden="true">{item.emoji}</span>
                </button>
              );
            }),
          )}
        </div>
        {!items.length && <p role="status">{loading ? 'Loading emoji…' : `No emoji match “${query}”.`}</p>}
      </div>
    </PopoverContent>
  );
}
