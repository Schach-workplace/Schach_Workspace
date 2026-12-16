import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Users, Hash, Search, Check } from 'lucide-react';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { Avatar, Modal } from '../components/UI';
import type { WorkspaceData } from '../types';
import {
  CHANNEL_TYPE_HINTS,
  CHANNEL_TYPE_LABELS,
  EMPTY_NAV,
  channelTypeRequest,
  compareCategories,
  compareSpaces,
  type ChannelType,
  type NavSnapshot,
} from '../../../shared/communication/spaces';
import { parseTagText } from '../../../shared/communication/threads';
export default function NewConversation({
  data,
  command,
  onOpen,
  onClose,
  nav = EMPTY_NAV,
  initialKind = 'dm',
  initialSpaceId = '',
  initialCategoryId = '',
}: {
  data: WorkspaceData;
  command: <T>(path: string, body: unknown, method?: string) => Promise<T>;
  onOpen: (id: string) => Promise<void>;
  onClose: () => void;
  /** T019: spaces the actor may create channels in. */
  nav?: NavSnapshot;
  initialKind?: 'dm' | 'group' | 'channel';
  initialSpaceId?: string;
  initialCategoryId?: string;
}) {
  const [kind, setKind] = useState<'dm' | 'group' | 'channel'>(initialKind);
  const [title, setTitle] = useState('');
  const [query, setQuery] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [channelType, setChannelType] = useState<ChannelType>('private');
  const [spaceId, setSpaceId] = useState(initialSpaceId);
  const [categoryId, setCategoryId] = useState(initialCategoryId);
  const [topic, setTopic] = useState('');
  // T022.03: a forum channel lists its top-level messages as topics.
  const [forum, setForum] = useState(false);
  const [tagText, setTagText] = useState('');
  const publicChannel = kind === 'channel' && channelType !== 'private';
  const spaces = nav.spaces.filter((s) => s.canCreateChannel && !s.archived).sort(compareSpaces);
  const categories = nav.categories.filter((c) => c.spaceId === spaceId).sort(compareCategories);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const people = data.people.filter(
    (p) =>
      p.active &&
      p.id !== data.me.id &&
      p.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  async function create(participants = ids) {
    if (busy) return;
    const tags = parseTagText(tagText);
    if (kind === 'channel' && forum && tags.error) {
      setError(tags.error);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const channel = kind === 'channel' ? channelTypeRequest(channelType) : null;
      const result = await command<{ id: string }>('/conversations', {
        kind,
        ...(kind !== 'dm' ? { title: title.trim() } : {}),
        participantIds: participants,
        public: kind === 'channel' && publicChannel,
        ...(channel?.postingPolicy === 'announcement' ? { postingPolicy: 'announcement' } : {}),
        ...(kind === 'channel' && spaceId ? { spaceId } : {}),
        ...(kind === 'channel' && spaceId && categoryId ? { categoryId } : {}),
        ...(kind === 'channel' && topic.trim() ? { topic: topic.trim() } : {}),
        ...(kind === 'channel' && forum ? { layout: 'forum', forumTags: tags.tags } : {}),
      });
      if (alive.current) await onOpen(result.id);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return (
    <Modal
      open
      title="New conversation"
      description="Start with a person, or bring your team together."
      onClose={onClose}
    >
      <div className="connect-dialog-body">
        <div className="connect-kind-picker">
          {(
            [
              ['dm', 'Direct message', MessageCircle],
              ['group', 'Private group', Users],
              ['channel', 'Channel', Hash],
            ] as const
          ).map(([value, label, Icon]) => (
            <Button
              type="button"
              key={value}
              aria-pressed={kind === value}
              disabled={busy}
              onClick={() => {
                setKind(value);
                setIds([]);
                setError('');
              }}
            >
              <Icon size={19} />
              {label}
            </Button>
          ))}
        </div>
        {kind === 'dm' ? (
          <p className="connect-hint">
            Choose a person to open your existing chat or start a new one. Only the two of you can
            access it.
          </p>
        ) : (
          <Label>
            Conversation name
            <Input
              maxLength={120}
              placeholder={kind === 'group' ? 'e.g. Site coordination' : 'e.g. Project updates'}
              value={title}
              disabled={busy}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Label>
        )}
        {kind === 'channel' && (
          <>
            <div className="connect-kind-picker" role="group" aria-label="Channel type">
              {(['standard', 'private', 'announcement'] as const).map((value) => (
                <Button
                  type="button"
                  key={value}
                  aria-pressed={channelType === value}
                  disabled={busy}
                  onClick={() => setChannelType(value)}
                >
                  {CHANNEL_TYPE_LABELS[value]}
                </Button>
              ))}
            </div>
            <p className="connect-hint">{CHANNEL_TYPE_HINTS[channelType]}</p>
            <Label className="connect-checkbox">
              <input
                type="checkbox"
                checked={forum}
                disabled={busy}
                onChange={(e) => setForum(e.target.checked)}
              />
              Forum: each new message starts a topic with replies, tags and a resolved status
            </Label>
            {forum && (
              <Label>
                Topic tags (optional, comma-separated)
                <Input
                  value={tagText}
                  disabled={busy}
                  placeholder="e.g. question, bug, idea"
                  onChange={(e) => setTagText(e.target.value)}
                />
              </Label>
            )}
            <Label>
              Topic (optional)
              <Input
                maxLength={250}
                value={topic}
                disabled={busy}
                placeholder="What this channel is for"
                onChange={(e) => setTopic(e.target.value.replace(/[\r\n]+/g, ' '))}
              />
            </Label>
            {(spaces.length > 0 || spaceId) && (
              <Label>
                Space
                <WorkspaceSelect
                  aria-label="Space"
                  value={spaceId}
                  onValueChange={(value) => {
                    setSpaceId(value);
                    setCategoryId('');
                  }}
                >
                  <SelectOption value="">No space (company channels)</SelectOption>
                  {spaces.map((s) => (
                    <SelectOption key={s.id} value={s.id}>
                      {s.name}
                    </SelectOption>
                  ))}
                </WorkspaceSelect>
              </Label>
            )}
            {spaceId && categories.length > 0 && (
              <Label>
                Category
                <WorkspaceSelect aria-label="Category" value={categoryId} onValueChange={setCategoryId}>
                  <SelectOption value="">Uncategorized</SelectOption>
                  {categories.map((c) => (
                    <SelectOption key={c.id} value={c.id}>
                      {c.name}
                    </SelectOption>
                  ))}
                </WorkspaceSelect>
              </Label>
            )}
          </>
        )}
        <Label className="connect-search">
          <Search size={17} />
          <Input
            aria-label="Find a person"
            placeholder="Find a person…"
            value={query}
            disabled={busy}
            onChange={(e) => setQuery(e.target.value)}
          />
        </Label>
        <div className="connect-people">
          {people.map((p) => (
            <Button
              type="button"
              aria-label={p.name}
              aria-pressed={kind === 'dm' ? undefined : ids.includes(p.id)}
              disabled={busy}
              key={p.id}
              onClick={() =>
                kind === 'dm'
                  ? void create([p.id])
                  : setIds((old) =>
                      old.includes(p.id) ? old.filter((id) => id !== p.id) : [...old, p.id],
                    )
              }
            >
              <Avatar name={p.name} />
              <span className="connect-people-copy">
                <strong>{p.name}</strong>
                <small>
                  {kind === 'dm'
                    ? 'Open direct message'
                    : ids.includes(p.id)
                      ? 'Selected'
                      : 'Add to conversation'}
                </small>
              </span>
              {ids.includes(p.id) && <Check size={18} aria-hidden="true" />}
            </Button>
          ))}
          {people.length === 0 && (
            <p className="connect-hint">No active people match your search.</p>
          )}
        </div>
        {error && (
          <p role="alert" className="connect-error">
            {error}
          </p>
        )}
        {busy && (
          <p role="status" className="connect-hint">
            Opening conversation…
          </p>
        )}
        {kind !== 'dm' && (
          <div className="connect-dialog-footer">
            <span>
              {ids.length} {ids.length === 1 ? 'person' : 'people'} selected
            </span>
            <Button
              variant="default"
              size="workspace"
              className="button button-primary"
              disabled={busy || !title.trim() || (!publicChannel && ids.length === 0)}
              onClick={() => void create()}
            >
              {busy
                ? 'Creating…'
                : kind === 'channel'
                  ? `Create ${CHANNEL_TYPE_LABELS[channelType].toLowerCase()}`
                  : 'Create conversation'}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
