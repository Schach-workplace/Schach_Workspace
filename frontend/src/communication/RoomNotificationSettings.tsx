import { useEffect, useId, useState } from 'react';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import {
  levelLabels,
  NOTIFICATION_LEVELS,
  parseRoomLevel,
  type RoomNotificationLevel,
} from '../../../shared/communication/notifications';
import { notificationsChanged } from './notifications';

/**
 * T026.01: this person's notification level for one room. `command` is the
 * room-scoped request of the conversation view, so a lost room closes the
 * view like every other room request.
 */
export default function RoomNotificationSettings({
  conversationId,
  command,
}: {
  conversationId: string;
  command: <T>(path: string, body: unknown, method?: string) => Promise<T>;
}) {
  const id = useId();
  const path = `/conversations/${encodeURIComponent(conversationId)}/notifications`;
  const [level, setLevel] = useState<RoomNotificationLevel | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    command<unknown>(path, undefined, 'GET')
      .then((v) => {
        if (current) setLevel(parseRoomLevel(v));
      })
      .catch(() => {
        if (current) setLevel(null);
      });
    return () => {
      current = false;
    };
  }, [path]);
  if (!level) return null;
  async function change(next: string) {
    setSaving(true);
    setError('');
    try {
      setLevel(parseRoomLevel(await command<unknown>(path, { level: next }, 'PUT')));
      notificationsChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="connect-settings-block connect-room-notifications">
      <label htmlFor={id} className="connect-settings-heading">
        Notifications for this conversation
      </label>
      <WorkspaceSelect
        id={id}
        value={level.explicit ? level.level : 'default'}
        disabled={saving}
        onValueChange={(value) => void change(value)}
      >
        <SelectOption value="default">Default ({levelLabels[level.default]})</SelectOption>
        {NOTIFICATION_LEVELS.map((value) => (
          <SelectOption key={value} value={value}>
            {levelLabels[value]}
          </SelectOption>
        ))}
      </WorkspaceSelect>
      <small>
        Personal mentions always reach you, even when muted. Do not disturb pauses every alert.
      </small>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
