import { useEffect, useId, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';

const path = '/connect/v2/presence/preference';

/**
 * T025.04: each person decides whether to share when they were last online.
 * Off by default. Reciprocal like read receipts: only people who share their
 * own see anyone else's. The choice applies to the whole company; online,
 * away and offline are shown either way.
 */
export default function LastSeenSettings({
  command,
}: {
  command: <T>(path: string, body: unknown, method?: string) => Promise<T>;
}) {
  const id = useId();
  const [share, setShare] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    command<{ shareLastSeen?: unknown }>(path, undefined, 'GET')
      .then((v) => {
        if (current) setShare(typeof v?.shareLastSeen === 'boolean' ? v.shareLastSeen : null);
      })
      .catch(() => {
        // Older servers have no preference: the setting is not offered.
        if (current) setShare(null);
      });
    return () => {
      current = false;
    };
  }, []);
  if (share === null) return null;
  async function change(next: boolean) {
    setSaving(true);
    setError('');
    try {
      const v = await command<{ shareLastSeen: boolean }>(path, { shareLastSeen: next }, 'PATCH');
      setShare(v.shareLastSeen);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="connect-settings-block connect-receipt-settings">
      <h3>Last seen</h3>
      <label htmlFor={id} className="connect-receipt-toggle">
        <Checkbox
          id={id}
          checked={share}
          disabled={saving}
          onCheckedChange={(checked) => void change(checked === true)}
        />
        <span>Share when I was last online</span>
      </label>
      <small>
        {share
          ? 'On: while you are offline, people in this company who also share theirs can see when you were last online, to the minute.'
          : 'Off: nobody sees when you were last online, and you do not see when others were. Online, away and offline still show.'}
      </small>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
