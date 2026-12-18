import { useEffect, useId, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';

const path = '/connect/v2/receipts/preference';

/**
 * T002.04: each person decides whether to share read receipts. Turning it
 * off also hides other people's receipts (reciprocal). The choice applies to
 * every DM and small group in this company.
 */
export default function ReceiptSettings({
  command,
  limited,
}: {
  command: <T>(path: string, body: unknown, method?: string) => Promise<T>;
  /** True in a group too large for seen-by: explain why none show here. */
  limited?: boolean;
}) {
  const id = useId();
  const [share, setShare] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    command<{ shareReceipts?: unknown }>(path, undefined, 'GET')
      .then((v) => {
        if (current) setShare(typeof v?.shareReceipts === 'boolean' ? v.shareReceipts : null);
      })
      .catch(() => {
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
      const v = await command<{ shareReceipts: boolean }>(path, { shareReceipts: next }, 'PATCH');
      setShare(v.shareReceipts);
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
          <h3><label htmlFor={id}>Read receipts</label></h3>
          <small id={id + '-description'}>
            {share
              ? 'People in direct messages and groups of up to 8 can see when you have read their messages.'
              : 'Off: others cannot see when you read their messages, and you do not see their read receipts.'}
            {limited && ' This conversation is too large to show read receipts.'}
          </small>
        </div>
        <Checkbox
          id={id}
          aria-label="Share read receipts"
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
