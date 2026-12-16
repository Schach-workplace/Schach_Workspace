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
  placementOptions,
  type NavSnapshot,
} from '../../../shared/communication/spaces';
import { parseTagText } from '../../../shared/communication/threads';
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
  const [tagText, setTagText] = useState((conversation.forumTags ?? []).join(', '));
  const forum = conversation.layout === 'forum';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  if (conversation.kind === 'dm') return null;
  const type = channelType(conversation);
  const category = nav.categories.find((c) => c.id === conversation.categoryId);
  // Shared with mobile: moving needs management of the space (the server
  // also accepts room managers moving into a space they belong to).
  const {
    placeable,
    spaces: targets,
    categories: categoryChoices,
    space,
  } = placementOptions(nav, conversation, permissions);
  async function save(body: Record<string, unknown>, message: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setSaved('');
    try {
      await command(
        `/conversations/${conversation.id}`,
        { expectedVersion: conversation.version, ...body },
        'PATCH',
      );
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
            <Input
              maxLength={12}
              value={icon}
              disabled={busy}
              onChange={(e) => setIcon(e.target.value.trim())}
            />
          </Label>
          <Button
            disabled={busy}
            onClick={() => void save({ topic, description, icon }, 'Details saved.')}
          >
            Save details
          </Button>
        </>
      ) : (
        <>
          {conversation.topic && <p>{conversation.topic}</p>}
          {conversation.description && (
            <p className="connect-channel-description">{conversation.description}</p>
          )}
        </>
      )}
      {canPolicy && (
        <Button
          disabled={busy}
          onClick={() =>
            void save(
              {
                postingPolicy:
                  conversation.postingPolicy === 'announcement' ? 'open' : 'announcement',
              },
              'Posting policy saved.',
            )
          }
        >
          {conversation.postingPolicy === 'announcement'
            ? 'Let every member post'
            : 'Make announcement channel'}
        </Button>
      )}
      {/* T022.03: forum layout and the tags its topics may use. */}
      {canEdit && conversation.kind === 'channel' && (
        <>
          <Button
            disabled={busy}
            onClick={() =>
              void save(
                { layout: forum ? 'chat' : 'forum' },
                forum ? 'The channel is a chat again.' : 'The channel is now a forum.',
              )
            }
          >
            {forum ? 'Turn forum back into chat' : 'Make forum channel'}
          </Button>
          {forum && (
            <>
              <Label>
                Topic tags (comma-separated)
                <Input value={tagText} disabled={busy} onChange={(e) => setTagText(e.target.value)} />
              </Label>
              <Button
                disabled={busy}
                onClick={() => {
                  const parsed = parseTagText(tagText);
                  if (parsed.error) setError(parsed.error);
                  else void save({ forumTags: parsed.tags }, 'Topic tags saved.');
                }}
              >
                Save topic tags
              </Button>
            </>
          )}
        </>
      )}
      {!canEdit && forum && (conversation.forumTags ?? []).length > 0 && (
        <p className="connect-hint">Topic tags: {(conversation.forumTags ?? []).join(', ')}</p>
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
            {categoryChoices.map((c) => (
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
