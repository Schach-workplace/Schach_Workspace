import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, Hash, Users } from 'lucide-react';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { ConnectCreateActions, ConnectModal, ConnectPeoplePicker, toggleConnectMember } from './ConnectModal';
import { useEverybody } from './useCompanyPeople';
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
// Above the people, as in the app. Each opens its own form
const NEW_ROOMS = [
  ['group', 'New group', Users],
  ['channel', 'New channel', Hash],
] as const;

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
  const id = useId();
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
  const { people, failed, retry } = useEverybody(data.company.id, data.people, data.me.id);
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
  function change(next: typeof kind) {
    setKind(next);
    setIds([]);
    setError('');
  }
  const canCreate = title.trim().length > 0 && (publicChannel || ids.length > 0);
  const picker = (
    <>
    {failed && (
      <Alert>
        <AlertDescription>Not all colleagues could be loaded. The list may be incomplete.</AlertDescription>
        <Button type="button" variant="outline" onClick={retry}>Try again</Button>
      </Alert>
    )}
    <ConnectPeoplePicker
      heading={kind === 'dm' ? 'People' : 'Members'}
      hint={
        kind === 'dm'
          ? 'Everybody in your company. Press a name to open the chat.'
          : publicChannel
            ? 'Add members now, or let people join later.'
            : 'Choose who can access this conversation.'
      }
      people={people}
      selected={kind === 'dm' ? undefined : ids}
      disabled={busy}
      onPick={(id) => {
        if (kind === 'dm') void create([id]);
        else setIds((old) => toggleConnectMember(old, id));
      }}
    />
    </>
  );
  return (
    <ConnectModal
      title={kind === 'dm' ? 'New conversation' : kind === 'group' ? 'New group' : 'New channel'}
      description={
        kind === 'dm'
          ? 'Chat with a colleague, or make a group or a channel.'
          : kind === 'group'
            ? 'A private chat of the people that you choose.'
            : 'A chat about one thing.'
      }
      onClose={onClose}
      wide={kind !== 'dm'}
      footer={kind !== 'dm' && (
        <ConnectCreateActions selected={ids.length} disabled={busy || !canCreate} busy={busy}>
          {kind === 'channel'
            ? 'Create ' + CHANNEL_TYPE_LABELS[channelType].toLowerCase()
            : 'Create conversation'}
        </ConnectCreateActions>
      )}
    >
      <FieldGroup
        as="form"
        id="connect-create-form"
        className="connect-modal-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (kind !== 'dm' && canCreate) void create();
        }}
      >
        {kind === 'dm' ? (
          <div className="connect-new-rooms">
            {NEW_ROOMS.map(([value, label, Icon]) => (
              <Button key={value} type="button" variant="outline" disabled={busy} onClick={() => change(value)}>
                <Icon aria-hidden="true" />
                {label}
              </Button>
            ))}
          </div>
        ) : initialKind === 'dm' ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="connect-new-back"
            disabled={busy}
            onClick={() => change('dm')}
          >
            <ArrowLeft aria-hidden="true" />
            Back to people
          </Button>
        ) : null}
        {kind === 'dm' ? picker : (
          <div className="connect-modal-columns">
            <FieldGroup className="connect-modal-fields">
              <Field>
                <FieldLabel htmlFor={id + '-name'}>Conversation name</FieldLabel>
                <Input
                  id={id + '-name'}
                  maxLength={120}
                  placeholder={kind === 'group' ? 'e.g. Site coordination' : 'e.g. Project updates'}
                  value={title}
                  disabled={busy}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </Field>
              {kind === 'channel' && (
                <>
                  <Field>
                    <FieldTitle id={id + '-channel-type'}>Channel type</FieldTitle>
                    <div
                      className="connect-modal-options"
                      role="group"
                      aria-labelledby={id + '-channel-type'}
                      aria-describedby={id + '-channel-hint'}
                    >
                      {(['standard', 'private', 'announcement'] as const).map((value) => (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          key={value}
                          aria-pressed={channelType === value}
                          disabled={busy}
                          onClick={() => setChannelType(value)}
                        >
                          {CHANNEL_TYPE_LABELS[value]}
                        </Button>
                      ))}
                    </div>
                    <FieldDescription id={id + '-channel-hint'}>
                      {CHANNEL_TYPE_HINTS[channelType]}
                    </FieldDescription>
                  </Field>
                  <Field orientation="horizontal">
                    <Checkbox
                      id={id + '-forum'}
                      checked={forum}
                      disabled={busy}
                      aria-describedby={id + '-forum-hint'}
                      onCheckedChange={(checked) => setForum(checked === true)}
                    />
                    <FieldContent>
                      <FieldLabel htmlFor={id + '-forum'}>Forum</FieldLabel>
                      <FieldDescription id={id + '-forum-hint'}>
                        Each new message starts a topic with replies, tags and a resolved status.
                      </FieldDescription>
                    </FieldContent>
                  </Field>
                  {forum && (
                    <Field>
                      <FieldLabel htmlFor={id + '-tags'}>Topic tags (optional, comma-separated)</FieldLabel>
                      <Input
                        id={id + '-tags'}
                        value={tagText}
                        disabled={busy}
                        placeholder="e.g. question, bug, idea"
                        onChange={(e) => setTagText(e.target.value)}
                      />
                    </Field>
                  )}
                  <Field>
                    <FieldLabel htmlFor={id + '-topic'}>Topic (optional)</FieldLabel>
                    <Input
                      id={id + '-topic'}
                      maxLength={250}
                      value={topic}
                      disabled={busy}
                      placeholder="What this channel is for"
                      onChange={(e) => setTopic(e.target.value.replace(/[\r\n]+/g, ' '))}
                    />
                  </Field>
                  {(spaces.length > 0 || spaceId) && (
                    <Field>
                      <FieldLabel htmlFor={id + '-space'}>Space</FieldLabel>
                      <WorkspaceSelect
                        id={id + '-space'}
                        disabled={busy}
                        value={spaceId}
                        onValueChange={(value) => {
                          setSpaceId(value);
                          setCategoryId('');
                        }}
                      >
                        <SelectOption value="">No space (company channels)</SelectOption>
                        {spaces.map((s) => (
                          <SelectOption key={s.id} value={s.id}>{s.name}</SelectOption>
                        ))}
                      </WorkspaceSelect>
                    </Field>
                  )}
                  {spaceId && categories.length > 0 && (
                    <Field>
                      <FieldLabel htmlFor={id + '-category'}>Category</FieldLabel>
                      <WorkspaceSelect
                        id={id + '-category'}
                        value={categoryId}
                        disabled={busy}
                        onValueChange={setCategoryId}
                      >
                        <SelectOption value="">Uncategorized</SelectOption>
                        {categories.map((c) => (
                          <SelectOption key={c.id} value={c.id}>{c.name}</SelectOption>
                        ))}
                      </WorkspaceSelect>
                    </Field>
                  )}
                </>
              )}
            </FieldGroup>
            {picker}
          </div>
        )}
        <FieldError>{error}</FieldError>
        {kind === 'dm' && busy && (
          <p role="status" className="connect-modal-hint">Opening conversation…</p>
        )}
      </FieldGroup>
    </ConnectModal>
  );
}
