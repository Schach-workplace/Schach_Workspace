// T052: the tenant switch of external shared channels, for company admins.
// T050 seam: when AutomationAdmin (T050) is merged, this switch can move into
// its feature list; the path and the answer are the same.
import { useEffect, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { request } from '../data/api';
import {
  externalFeaturePath,
  parseExternalFeature,
  tenantFeaturesPath,
} from '../../../shared/communication/externalChannels';

export default function ExternalChannelsAdmin({ company }: { company: string }) {
  const base = `/companies/${encodeURIComponent(company)}`;
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    request<unknown>(base + tenantFeaturesPath)
      .then((raw) => {
        const f = parseExternalFeature(raw);
        if (current) setOn(f.canManage ? f.on : null);
      })
      .catch(() => {
        if (current) setOn(null);
      });
    return () => {
      current = false;
    };
  }, [base]);
  if (on === null) return null;
  async function change(enabled: boolean) {
    setBusy(true);
    setError('');
    try {
      await request(base + externalFeaturePath, { method: 'PUT', body: { enabled } });
      setOn(enabled);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The change failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card as="section" className="panel settings-section" aria-label="External shared channels">
      <div className="section-header">
        <div>
          <h2>External shared channels (pilot)</h2>
          <p>
            Lets a company admin give one person outside the company access to one channel, for a limited
            time. Off by default. The server operator must approve it first, after the security review and
            once everyone’s app shows the external labels. Switching it off ends every external guest’s
            access at once and for good.
          </p>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <Label>
        <input
          type="checkbox"
          aria-label="External shared channels"
          checked={on}
          disabled={busy}
          onChange={(e) => void change(e.target.checked)}
        />
        External shared channels
      </Label>
    </Card>
  );
}
