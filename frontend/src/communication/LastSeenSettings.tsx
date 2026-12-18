import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';

const path = '/connect/v2/presence/preference';

/** The loaded choice, or why there is none yet. */
type Loaded = boolean | 'loading' | 'missing' | 'failed';

const notFound = (e: unknown) => (e as { status?: unknown } | null)?.status === 404;

/**
 * T025.04: each person decides whether to share when they were last online.
 * Off by default. Reciprocal like read receipts: only people who share their
 * own see anyone else's. The choice applies to the whole company; online,
 * away and offline are shown either way. A server without the preference
 * (404) does not offer it; any other failed read shows an error and a retry.
 */
export default function LastSeenSettings({
  command,
}: {
  command: <T>(path: string, body: unknown, method?: string) => Promise<T>;
}) {
  const id = useId();
  const [share, setShare] = useState<Loaded>('loading');
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    command<{ shareLastSeen?: unknown }>(path, undefined, 'GET')
      .then((v) => {
        if (current) setShare(typeof v?.shareLastSeen === 'boolean' ? v.shareLastSeen : 'missing');
      })
      .catch((e: unknown) => {
        if (current) setShare(notFound(e) ? 'missing' : 'failed');
      });
    return () => {
      current = false;
    };
  }, [attempt]);
  if (share === 'loading' || share === 'missing') return null;
  if (share === 'failed') {
    return (
      <div className="connect-settings-block connect-receipt-settings">
        <h3>Last seen</h3>
        <small role="alert">Your last-seen setting could not be loaded.</small>
        <Button
          type="button"
          className="button button-secondary button-small"
          onClick={() => {
            setShare('loading');
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  }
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
      <div className="connect-preference-row">
        <div className="connect-preference-copy">
          <h3><label htmlFor={id}>Last seen</label></h3>
          <small id={id + '-description'}>
            {share
              ? 'On: while you are offline, people in this company who also share theirs can see when you were last online, to the minute.'
              : 'Off: nobody sees when you were last online, and you do not see when others were. Online, away and offline still show.'}
          </small>
        </div>
        <Checkbox
          id={id}
          aria-label="Share when I was last online"
          aria-describedby={id + '-description'}
          checked={share}
          disabled={saving}
          onCheckedChange={(checked) => void change(checked === true)}
        />
      </div>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
