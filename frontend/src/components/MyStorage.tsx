// My storage: what this person stored in the company, how much of their space it uses, and saving and deleting it.
// The same rules and words as in the app (shared/communication/storage.ts).
import { Download, Trash2 } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { webEnv } from '@/webEnv';
import { formatFileSize } from '../../../shared/communication/channelFiles';
import {
  STORAGE_KIND_LABELS,
  STORAGE_KINDS,
  storageAlmostFull,
  storageDeleteCaution,
  storageDownloadPath,
  storageFreeText,
  storageItemFacts,
  storageItemKey,
  storageItemPath,
  storageItemTitle,
  storageNotesText,
  storagePath,
  storageSaveName,
  storageUsedText,
  type StorageItem,
  type StorageKind,
  type StoragePage,
  type StorageSort,
} from '../../../shared/communication/storage';
import { request } from '../data/api';
import { useWorkspace } from '../store';
import './ConfirmationDialog.css';
import { ErrorMessage, Modal } from './UI';

const messageOf = (e: unknown, otherwise: string) => (e instanceof Error && e.message ? e.message : otherwise);

export default function MyStorage() {
  const { companyId } = useWorkspace();
  const root = `/companies/${encodeURIComponent(companyId)}`;
  const [kind, setKind] = useState<StorageKind | ''>('');
  const [sort, setSort] = useState<StorageSort>('new');
  const [page, setPage] = useState<StoragePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState<readonly StorageItem[]>([]);
  const [asking, setAsking] = useState<readonly StorageItem[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState('');
  const [told, setTold] = useState('');
  const asked = useRef(0);

  async function read(offset = 0) {
    const mine = ++asked.current;
    setLoading(true);
    setError('');
    try {
      const answer = await request<StoragePage>(root + storagePath({ kind, sort, offset }));
      if (mine !== asked.current) return;
      setPage((old) => {
        if (!offset || !old) return answer;
        const known = new Set(old.items.map(storageItemKey));
        return {
          ...answer,
          items: [...old.items, ...answer.items.filter((item) => !known.has(storageItemKey(item)))],
        };
      });
    } catch (e) {
      if (mine === asked.current) setError(messageOf(e, 'Your storage did not load. Try again.'));
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  }
  const start = useEffectEvent(() => void read());
  useEffect(() => {
    setChosen([]);
    start();
    return () => {
      asked.current += 1;
    };
  }, [root, kind, sort]);

  const keys = new Set(chosen.map(storageItemKey));
  const caution = storageDeleteCaution(asking ?? []);

  function ask(what: readonly StorageItem[]) {
    setProblem('');
    setTold('');
    setAsking(what);
  }
  async function remove() {
    if (!asking) return;
    setDeleting(true);
    setProblem('');
    const kept: StorageItem[] = [];
    let failure: unknown;
    for (const item of asking) {
      try {
        await request(root + storageItemPath(item), { method: 'DELETE' });
      } catch (e) {
        // Gone already, for example from the phone: that is what the person wanted
        if ((e as { status?: number } | null)?.status === 404) continue;
        kept.push(item);
        failure = e;
      }
    }
    await read();
    setDeleting(false);
    setChosen(kept);
    if (kept.length) {
      setAsking(kept);
      setProblem(messageOf(failure, 'Not deleted. Try again.'));
      return;
    }
    setAsking(null);
    setTold(`Deleted. You got back ${formatFileSize(asking.reduce((sum, { size }) => sum + size, 0))}.`);
  }
  async function saveNotes(item: StorageItem) {
    setError('');
    try {
      const text = await storageNotesText(item, (path) => request<unknown>(root + path));
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = storageSaveName(item).replace(/[\\/:*?"<>|]/g, '-');
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setError(messageOf(e, 'Not saved. Try again.'));
    }
  }

  const percent = page ? Math.min(100, Math.round((page.usedBytes / page.limitBytes) * 100)) : 0;
  return (
    <Card as="section" className="panel settings-section" aria-label="My storage">
      <div className="section-header">
        <div>
          <h2>My storage</h2>
          <p>
            Files that you send in chats, recordings that you start and your meeting notes. Files of tasks
            do not count.
          </p>
        </div>
      </div>
      {page && (
        <div className="storage-sums">
          <p className="storage-used">
            <strong>{storageUsedText(page)}</strong>
            <span>{storageFreeText(page)}</span>
          </p>
          <progress
            className={storageAlmostFull(page) ? 'storage-bar storage-bar-full' : 'storage-bar'}
            max={100}
            value={percent}
            aria-label="Used storage"
          >
            {percent}%
          </progress>
          {storageAlmostFull(page) && (
            <p className="storage-warning" role="status">
              Delete what you do not need. With a full storage you cannot send files or start a recording.
            </p>
          )}
          <div className="storage-kinds" role="group" aria-label="Show">
            <button type="button" aria-pressed={!kind} onClick={() => setKind('')}>
              <span>All</span>
              <strong>{formatFileSize(page.usedBytes)}</strong>
            </button>
            {STORAGE_KINDS.map((one) => {
              const sum = page.kinds.find((row) => row.kind === one);
              return (
                <button key={one} type="button" aria-pressed={kind === one} onClick={() => setKind(one)}>
                  <span>
                    {STORAGE_KIND_LABELS[one]} ({sum?.count ?? 0})
                  </span>
                  <strong>{formatFileSize(sum?.bytes ?? 0)}</strong>
                </button>
              );
            })}
          </div>
          <div className="storage-tools">
            <label>
              Order{' '}
              <select value={sort} onChange={(e) => setSort(e.target.value as StorageSort)}>
                <option value="new">Newest first</option>
                <option value="large">Largest first</option>
              </select>
            </label>
            {chosen.length > 0 && (
              <Button
                variant="destructive"
                size="workspace"
                className="button button-danger"
                onClick={() => ask(chosen)}
              >
                <Trash2 size={14} />
                Delete {chosen.length} ({formatFileSize(chosen.reduce((sum, { size }) => sum + size, 0))})
              </Button>
            )}
          </div>
        </div>
      )}
      {told && <p role="status">{told}</p>}
      <ErrorMessage error={error} />
      {error && (
        <Button
          variant="secondary"
          size="workspace"
          className="button button-secondary"
          onClick={() => void read()}
        >
          Try again
        </Button>
      )}
      {page && !page.items.length && !loading && !error && <p>Nothing here.</p>}
      <ul className="storage-list" aria-busy={loading}>
        {page?.items.map((item) => {
          const key = storageItemKey(item);
          const title = storageItemTitle(item);
          const path = storageDownloadPath(item);
          return (
            <li key={key}>
              <Input
                type="checkbox"
                aria-label={`Choose ${title}`}
                checked={keys.has(key)}
                onChange={() =>
                  setChosen(
                    keys.has(key) ? chosen.filter((one) => storageItemKey(one) !== key) : [...chosen, item],
                  )
                }
              />
              <div>
                <strong>{title}</strong>
                <span>{storageItemFacts(item)}</span>
              </div>
              {item.canOpen &&
                (path ? (
                  <a
                    className="button button-secondary button-small"
                    href={`${(webEnv.VITE_API_URL ?? '').replace(/\/$/, '')}/api${root}${path}`}
                    download={storageSaveName(item)}
                    aria-label={`Download ${title}`}
                  >
                    <Download size={14} />
                    Download
                  </a>
                ) : (
                  <Button
                    variant="secondary"
                    size="workspace"
                    className="button button-secondary button-small"
                    aria-label={`Download ${title}`}
                    onClick={() => void saveNotes(item)}
                  >
                    <Download size={14} />
                    Download
                  </Button>
                ))}
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary button-small"
                aria-label={`Delete ${title}`}
                onClick={() => ask([item])}
              >
                <Trash2 size={14} />
                Delete
              </Button>
            </li>
          );
        })}
      </ul>
      {loading && <p role="status">Loading…</p>}
      {page?.nextOffset !== undefined && !loading && (
        <Button
          variant="secondary"
          size="workspace"
          className="button button-secondary"
          onClick={() => void read(page.nextOffset)}
        >
          Show more
        </Button>
      )}
      <Modal
        className="confirmation-dialog"
        open={!!asking}
        onClose={() => {
          if (!deleting) setAsking(null);
        }}
        title={caution.title}
        description={`${caution.lines.join(' ')} You cannot undo this.`}
      >
        {problem && (
          <div className="storage-problem">
            <ErrorMessage error={problem} />
          </div>
        )}
        <div className="confirmation-actions">
          <Button
            variant="secondary"
            size="workspace"
            className="button button-secondary"
            disabled={deleting}
            onClick={() => setAsking(null)}
          >
            Keep
          </Button>
          <Button
            variant="destructive"
            size="workspace"
            className="button button-danger"
            disabled={deleting}
            onClick={() => void remove()}
          >
            {deleting ? 'Deleting…' : caution.confirm}
          </Button>
        </div>
      </Modal>
    </Card>
  );
}
