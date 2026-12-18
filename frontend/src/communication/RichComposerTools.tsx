import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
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
import { COMPOSER_EMOJI, emojiGridMove, emojiLabel, searchEmoji } from '../../../shared/communication/emoji';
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
      field.current?.focus();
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
  onEmoji,
  emojiOpen,
  disabled,
  formatting = true,
  includeEmoji = true,
  label = 'Formatting',
}: {
  onFormat: (kind: RichFormat) => void;
  onEmoji: () => void;
  emojiOpen: boolean;
  disabled?: boolean;
  /** False when the server has not advertised rich text: emoji only. */
  formatting?: boolean;
  includeEmoji?: boolean;
  label?: string;
}) {
  const apple = applePlatform();
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const actions = formatting ? RICH_FORMAT_ACTIONS : [];
  const count = actions.length + Number(includeEmoji);
  function move(event: KeyboardEvent<HTMLDivElement>) {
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
      {includeEmoji && <button
        type="button"
        className="connect-format-button"
        aria-label="Insert emoji"
        aria-haspopup="dialog"
        aria-expanded={emojiOpen}
        title="Insert emoji"
        tabIndex={active === count - 1 ? 0 : -1}
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onFocus={() => setActive(count - 1)}
        onClick={onEmoji}
      >
        <Smile size={15} aria-hidden="true" />
      </button>}
    </div>
  );
}

const COLUMNS = 8;

/**
 * The emoji picker: a search field and a grid with roving focus. Escape
 * closes it and returns focus to the caller; Enter or a click inserts.
 */
export function EmojiPicker({ onPick, onClose }: { onPick: (emoji: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const id = useId();
  const items = searchEmoji(query);
  useEffect(() => {
    search.current?.focus();
  }, []);
  useEffect(() => {
    setActive(0);
  }, [query]);
  function focus(index: number) {
    setActive(index);
    grid.current?.querySelectorAll<HTMLButtonElement>('button')[index]?.focus();
  }
  return (
    <div
      className="connect-emoji-picker"
      role="dialog"
      aria-label="Emoji"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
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
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && items.length) {
            e.preventDefault();
            focus(0);
          }
          if (e.key === 'Enter' && items.length) {
            e.preventDefault();
            onPick(items[0].emoji);
          }
        }}
      />
      {!query && <p className="sr-only">{COMPOSER_EMOJI.map((g) => g.group).join(', ')}</p>}
      <div
        ref={grid}
        className="connect-emoji-grid"
        role="group"
        aria-label={query ? `Emoji matching ${query}` : 'All emoji'}
        onKeyDown={(e) => {
          const next = emojiGridMove(active, items.length, COLUMNS, e.key);
          if (next === null) return;
          e.preventDefault();
          focus(next);
        }}
      >
        {items.map((item, index) => (
          <button
            type="button"
            key={item.emoji}
            className="connect-emoji"
            aria-label={emojiLabel(item)}
            title={item.name}
            tabIndex={index === active ? 0 : -1}
            onClick={() => onPick(item.emoji)}
          >
            <span aria-hidden="true">{item.emoji}</span>
          </button>
        ))}
        {!items.length && <p role="status">No emoji match “{query}”.</p>}
      </div>
    </div>
  );
}
