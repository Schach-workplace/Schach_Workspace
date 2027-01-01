import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { useState } from 'react';
import { LockKeyhole, Globe2 } from 'lucide-react';
import { conversationParticipantNames } from '../../../shared/communication/identity';
import { Avatar } from '../components/UI';
import { useConfirmation } from '../components/ConfirmationDialog';
import type { Conversation, Member } from './types';
import type { WorkspaceData } from '../types';
import '../styles/connect-dialogs.css';
import ChannelDetails from './ChannelDetails';
import type { NavSnapshot } from '../../../shared/communication/spaces';
import { historyRuleText } from '../../../shared/communication/membership';
import { useEverybody } from './useCompanyPeople';
import RoomMembership from './RoomMembership';
import RoomRetentionPanel from './RetentionEditor';
export default function ConversationSettings({
  conversation,
  members,
  data,
  command,
  nav,
  onDetailsChanged,
  companyId,
}: {
  conversation: Conversation;
  members: Member[];
  data: WorkspaceData;
  command: <T>(path: string, body: unknown, method?: string) => Promise<T>;
  nav?: NavSnapshot;
  onDetailsChanged?: () => void;
  /** T020: enables join/leave, invitations and bans (needs the company for links). */
  companyId?: string;
}) {
  const [uid, setUid] = useState('');
  const [role, setRole] = useState('member');
  const [error, setError] = useState('');
  const confirm = useConfirmation();
  const colleagues = useEverybody(data.company.id, data.people).people;
  const names = conversationParticipantNames(conversation, [...colleagues, ...data.people]);
  const mine = members.find((m) => m.userId === data.me.id);
  const canManage = ['owner', 'moderator'].includes(mine?.role ?? '') && data.me.role !== 'viewer';
  async function change(userId: string, active: boolean, nextRole: string) {
    try {
      await command(`/conversations/${conversation.id}/members`, {
        expectedVersion: conversation.version,
        userId,
        active,
        role: nextRole,
      });
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const roleTone: Record<string, string> = {
    owner: 'pill-orange',
    moderator: 'pill-purple',
    member: 'pill-slate',
    viewer: 'pill-slate',
  };
  return (
    <section className="connect-settings" aria-label="Conversation settings and participants">
      <p className="connect-settings-privacy">
        {conversation.public ? <Globe2 size={15} /> : <LockKeyhole size={15} />}
        {historyRuleText(conversation)}
      </p>
      <ChannelDetails
        key={conversation.id + ':' + conversation.version}
        conversation={conversation}
        command={command}
        nav={nav}
        onChanged={onDetailsChanged}
      />
      {companyId && conversation.kind !== 'dm' && (
        <RoomMembership
          conversation={conversation}
          members={members}
          data={data}
          command={command}
          companyId={companyId}
        />
      )}
      {companyId && <RoomRetentionPanel companyId={companyId} conversationId={conversation.id} />}
      <div className="connect-settings-block">
        <h3>
          Participants <span>{members.length}</span>
        </h3>
        <ul className="connect-member-list">
          {members.map((m) => {
            const name = names[m.userId] ?? 'Company member';
            return (
              <li key={m.userId}>
                <Avatar name={name} size="sm" />
                <span className="connect-member-name">
                  <strong>{name}</strong>
                  <Badge className={'pill ' + (roleTone[m.role] ?? 'pill-slate')}>{m.role}</Badge>
                </span>
                {canManage && conversation.kind !== 'dm' && m.role !== 'owner' && (
                  <span className="connect-member-actions">
                    {mine?.role === 'owner' && (
                      <Button
                        className="button button-secondary button-small"
                        aria-label={`Transfer ownership to ${name}`}
                        onClick={async () => {
                          if (
                            await confirm({
                              title: `Make ${name} the owner?`,
                              description: 'You become an ordinary member. Only the new owner can give the chat back.',
                              confirmLabel: 'Transfer ownership',
                            })
                          )
                            await change(m.userId, true, 'owner');
                        }}
                      >
                        Transfer ownership
                      </Button>
                    )}
                    <Button
                      className="button button-secondary button-small connect-danger"
                      aria-label={`Remove participant ${name}`}
                      onClick={async () => {
                        if (
                          await confirm({
                            title: 'Remove this participant?',
                            description: `${name} will lose their membership in this conversation.`,
                            confirmLabel: 'Remove participant',
                          })
                        )
                          await change(m.userId, false, m.role);
                      }}
                    >
                      Remove
                    </Button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {canManage && conversation.kind !== 'dm' && (
        <div className="connect-settings-block">
          <h3>Add participant</h3>
          <div className="connect-add-member">
            <Label>
              Person
              <WorkspaceSelect value={uid} onValueChange={(selectedValue) => setUid(selectedValue)}>
                <SelectOption value="">Choose an active member</SelectOption>
                {colleagues
                  .filter((p) => !members.some((m) => m.userId === p.id))
                  .map((p) => (
                    <SelectOption key={p.id} value={p.id}>
                      {p.name}
                    </SelectOption>
                  ))}
              </WorkspaceSelect>
            </Label>
            <Label>
              Conversation role
              <WorkspaceSelect
                value={role}
                onValueChange={(selectedValue) => setRole(selectedValue)}
              >
                <SelectOption>member</SelectOption>
                <SelectOption>viewer</SelectOption>
                <SelectOption>moderator</SelectOption>
              </WorkspaceSelect>
            </Label>
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              disabled={!uid}
              onClick={() => void change(uid, true, role)}
            >
              Add participant
            </Button>
          </div>
        </div>
      )}
      {(canManage || conversation.kind === 'dm') && (
        <div className="connect-settings-block connect-settings-manage">
          {canManage && (
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={() =>
                void command(
                  `/conversations/${conversation.id}`,
                  { expectedVersion: conversation.version, archived: !conversation.archived },
                  'PATCH',
                ).catch((e) => setError(e.message))
              }
            >
              {conversation.archived ? 'Reopen conversation' : 'Archive conversation'}
            </Button>
          )}
          {conversation.kind === 'dm' && members.some((m) => m.userId !== data.me.id) && (
            <Button
              className="button button-secondary connect-danger"
              onClick={async () => {
                const target = members.find((m) => m.userId !== data.me.id);
                if (!target) return;
                const blocked = !conversation.blockedByYou;
                if (
                  blocked &&
                  !(await confirm({
                    title: 'Block direct messages and calls?',
                    description:
                      'Neither of you can send new private messages or start private calls until the block is removed.',
                    confirmLabel: 'Block',
                  }))
                )
                  return;
                await command('/communication/blocks', {
                  userId: target.userId,
                  blocked,
                }).catch((e) => setError(e.message));
              }}
            >
              {conversation.blockedByYou
                ? 'Unblock direct messages and calls'
                : 'Block direct messages and calls'}
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </section>
  );
}
