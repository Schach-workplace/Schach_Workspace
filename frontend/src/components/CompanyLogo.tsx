import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ImagePlus } from 'lucide-react';
import { companyLogoURL, request } from '../data/api';
import { useWorkspace } from '../store';
import type { Company } from '../types';
import { ErrorMessage } from './UI';
import { useConfirmation } from './ConfirmationDialog';

export function CompanyMark({
  company,
  className = '',
  style,
  children,
}: {
  company: Company;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const [failedURL, setFailedURL] = useState('');
  const url = company.logoId ? companyLogoURL(company.id, company.logoId) : '';
  const showLogo = url !== '' && url !== failedURL;
  return (
    <span
      className={showLogo ? `${className} company-mark-with-logo` : className}
      style={showLogo ? undefined : style}
      aria-hidden="true"
    >
      {showLogo ? <img src={url} alt="" onError={() => setFailedURL(url)} /> : children}
    </span>
  );
}

export function CompanyLogoControls({ company }: { company: Company }) {
  const store = useWorkspace();
  const confirm = useConfirmation();
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(file?: File) {
    setError('');
    if (file && file.size > 2 * 1024 * 1024) {
      setError('Choose a company logo no larger than 2 MB.');
      return;
    }
    setBusy(true);
    try {
      let body: FormData | undefined;
      if (file) {
        body = new FormData();
        body.append('file', file);
      }
      await request(`/companies/${encodeURIComponent(company.id)}/logo`, {
        method: file ? 'PUT' : 'DELETE',
        body,
      });
      await Promise.all([store.refresh(), store.refreshSession()]);
      store.notify(file ? 'Company logo saved.' : 'Company logo removed.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update the company logo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="company-logo-controls">
      <Input
        ref={fileInput}
        type="file"
        accept="image/png,image/jpeg"
        aria-label="Company logo file"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void save(file);
        }}
      />
      <div className="company-logo-actions">
        <Button
          variant="secondary"
          size="workspace"
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
        >
          <ImagePlus size={15} />
          {company.logoId ? 'Replace logo' : 'Upload logo'}
        </Button>
        {company.logoId && (
          <Button
            variant="secondary"
            size="workspace"
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={async () => {
              if (
                await confirm({
                  title: 'Remove company logo?',
                  description: 'Workspace will display the default company icon instead.',
                  confirmLabel: 'Remove logo',
                })
              )
                await save();
            }}
          >
            Remove logo
          </Button>
        )}
      </div>
      <p className="field-help">PNG or JPEG, up to 2 MB and 2,048 × 2,048 pixels.</p>
      {busy && <p role="status">Updating company logo…</p>}
      <ErrorMessage error={error} />
    </div>
  );
}
