// T019.02/.03: channel topic, description, icon, posting policy and place in
// a space. Fields are editable only when the server's room permissions say so
// (it checks again on save); otherwise they are shown read-only.
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import {
  CHANNEL_TYPE_LABELS,
  EMPTY_NAV,
  channelType,
  compareCategories,
  compareSpaces,
  type NavSnapshot,
} from '../../../shared/communication/spaces';
import type { Conversation } from './types';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

export default function ChannelDetails({
  conversation,
  command,
  nav = EMPTY_NAV,
  onChanged,
}: {
  conversation: Conversation;
  command: Command;
  nav?: NavSnapshot;
  onChanged?: () => void;
}) {
  const permissions = conversation.permissions;
  const canEdit = !!permissions?.editDetails;
  const canPolicy = !!permissions?.setPostingPolicy && conversation.kind === 'channel';
  const [topic, setTopic] = useState(conversation.topic ?? '');
  const [description, setDescription] = useState(conversation.description ?? '');
  const [icon, setIcon] = useState(conversation.icon ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  if (conversation.kind === 'dm') return null;
  const type = channelType(conversation);
  const space = nav.spaces.find((s) => s.id === conversation.spaceId);
  const category = nav.categories.find((c) => c.id === conversation.categoryId);
  // Moving needs management of the space (the server also accepts room
  // managers moving into a space they belong to).
  const placeable =
    conversation.kind === 'channel' && (!space || space.canManage) && (permissions?.manage || space?.canManage);
  const targets = nav.spaces
    .filter((s) => !s.archived && (s.canManage || (permissions?.manage && s.canCreateChannel)))
    .sort(compareSpaces);
  async function save(body: Record<string, unknown>, message: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setSaved('');
    try {
      await command(`/conversations/${conversation.id}`, { expectedVersion: conversation.version, ...body }, 'PATCH');
      setSaved(message);
      onChanged?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="connect-settings-block connect-channel-details" aria-label="Channel details">
      <h3>Details</h3>
      {type && <p className="connect-hint">{CHANNEL_TYPE_LABELS[type]}</p>}
      {space && (
        <p className="connect-hint">
          In {space.name}
          {category ? ` · ${category.name}` : ''}
        </p>
      )}
      {canEdit ? (
        <>
          <Label>
            Topic
            <Input
              maxLength={250}
              value={topic}
              disabled={busy}
              onChange={(e) => setTopic(e.target.value.replace(/[\r\n]+/g, ' '))}
            />
          </Label>
          <Label>
            Description
            <Textarea
              maxLength={1000}
              value={description}
              disabled={busy}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Label>
          <Label>
            Icon
            <Input maxLength={12} value={icon} disabled={busy} onChange={(e) => setIcon(e.target.value.trim())} />
          </Label>
          <Button disabled={busy} onClick={() => void save({ topic, description, icon }, 'Details saved.')}>
            Save details
          </Button>
        </>
      ) : (
        <>
          {conversation.topic && <p>{conversation.topic}</p>}
          {conversation.description && <p className="connect-channel-description">{conversation.description}</p>}
        </>
      )}
      {canPolicy && (
        <Button
          disabled={busy}
          onClick={() =>
            void save(
              { postingPolicy: conversation.postingPolicy === 'announcement' ? 'open' : 'announcement' },
              'Posting policy saved.',
            )
          }
        >
          {conversation.postingPolicy === 'announcement'
            ? 'Let every member post'
            : 'Make announcement channel'}
        </Button>
      )}
      {placeable && targets.length > 0 && (
        <Label>
          Space
          <WorkspaceSelect
            aria-label="Move to space"
            value={conversation.spaceId ?? ''}
            onValueChange={(value) => void save({ spaceId: value }, 'Channel moved.')}
          >
            <SelectOption value="">No space (company channels)</SelectOption>
            {targets.map((s) => (
              <SelectOption key={s.id} value={s.id}>
                {s.name}
              </SelectOption>
            ))}
          </WorkspaceSelect>
        </Label>
      )}
      {placeable && space?.canManage && (
        <Label>
          Category
          <WorkspaceSelect
            aria-label="Move to category"
            value={conversation.categoryId ?? ''}
            onValueChange={(value) => void save({ categoryId: value }, 'Channel moved.')}
          >
            <SelectOption value="">Uncategorized</SelectOption>
            {nav.categories
              .filter((c) => c.spaceId === space.id)
              .sort(compareCategories)
              .map((c) => (
                <SelectOption key={c.id} value={c.id}>
                  {c.name}
                </SelectOption>
              ))}
          </WorkspaceSelect>
        </Label>
      )}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="connect-hint">
          {saved}
        </p>
      )}
    </div>
  );
}
