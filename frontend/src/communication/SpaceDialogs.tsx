// T019.01: create and manage project, department and team spaces and their
// categories. Every right shown here is enforced again by the server.
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import { ArrowDown, ArrowUp, Building2, Check, FolderKanban, Trash2, Users } from 'lucide-react';
import { Avatar, Modal } from '../components/UI';
import type { WorkspaceData } from '../types';
import { ConnectCreateActions, ConnectModal, ConnectPeoplePicker, toggleConnectMember } from './ConnectModal';
import { useEverybody } from './useCompanyPeople';
import {
  SPACE_KIND_LABELS as KIND_LABELS,
  categoryDeletePath,
  categorySwap,
  compareCategories,
  createSpaceBody,
  spaceDraftReady,
  spaceMembersPath,
  spaceCategoriesPath,
  spacePath,
  SPACES_PATH,
  type NavCategory,
  type NavSnapshot,
  type NavSpace,
  type SpaceKind,
} from '../../../shared/communication/spaces';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

function useAlive() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}

const SPACE_TYPES = [
  ['team', Users],
  ['project', FolderKanban],
  ['department', Building2],
] as const;

export function CreateSpaceDialog({
  data,
  command,
  onCreated,
  onClose,
}: {
  data: WorkspaceData;
  command: Command;
  onCreated: (space: NavSpace) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<SpaceKind>('team');
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
  const [projectId, setProjectId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = useId();
  const alive = useAlive();
  const { people } = useEverybody(data.company.id, data.people, data.me.id);
  const draft = { kind, name, icon, memberIds: ids, projectId, departmentId };
  const ready = spaceDraftReady(draft);
  async function create() {
    if (busy || !ready) return;
    setBusy(true);
    setError('');
    try {
      const result = await command<{ space: NavSpace }>(SPACES_PATH, createSpaceBody(draft));
      if (alive.current) onCreated(result.space);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const linked = kind === 'project'
    ? { label: 'Project', id: projectId, choices: data.projects, set: setProjectId }
    : kind === 'department'
      ? { label: 'Department', id: departmentId, choices: data.departments, set: setDepartmentId }
      : null;

  return (
    <ConnectModal
      title="New space"
      description="Organize channels for a team, project, or department."
      onClose={onClose}
      wide
      footer={
        <ConnectCreateActions selected={ids.length} disabled={busy || !ready} busy={busy}>
          Create space
        </ConnectCreateActions>
      }
    >
      <FieldGroup
        as="form"
        id="connect-create-form"
        className="connect-modal-form"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <div className="connect-modal-options" role="group" aria-label="Space type">
          {SPACE_TYPES.map(([value, Icon]) => (
            <Button
              type="button"
              variant="outline"
              key={value}
              aria-pressed={kind === value}
              disabled={busy}
              onClick={() => setKind(value)}
            >
              <Icon aria-hidden="true" />
              {KIND_LABELS[value]}
            </Button>
          ))}
        </div>
        <div className="connect-modal-columns">
          <FieldGroup className="connect-modal-fields">
            {linked && (
              <Field key={kind}>
                <FieldLabel htmlFor={id + '-linked'}>{linked.label}</FieldLabel>
                <WorkspaceSelect
                  id={id + '-linked'}
                  value={linked.id}
                  disabled={busy}
                  onValueChange={(value) => {
                    linked.set(value);
                    const selected = linked.choices.find((choice) => choice.id === value);
                    if (selected && !name) setName(selected.name);
                  }}
                >
                  <SelectOption value="">
                    {'Choose a ' + linked.label.toLowerCase()}
                  </SelectOption>
                  {linked.choices.map((choice) => (
                    <SelectOption key={choice.id} value={choice.id}>{choice.name}</SelectOption>
                  ))}
                </WorkspaceSelect>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor={id + '-name'}>Space name</FieldLabel>
              <Input
                id={id + '-name'}
                maxLength={80}
                value={name}
                disabled={busy}
                placeholder="e.g. Apollo launch"
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={id + '-icon'}>Icon (optional)</FieldLabel>
              <Input
                id={id + '-icon'}
                maxLength={12}
                value={icon}
                disabled={busy}
                placeholder="An emoji, e.g. 🚀"
                onChange={(e) => setIcon(e.target.value.trim())}
              />
            </Field>
          </FieldGroup>
          <ConnectPeoplePicker
            heading={kind === 'team' ? 'Members' : 'Additional members'}
            hint={kind === 'team' ? 'Choose who can access this space.' : 'Existing ' + kind + ' members join automatically.'}
            people={people}
            selected={ids}
            disabled={busy}
            onPick={(memberId) => setIds((old) => toggleConnectMember(old, memberId))}
          />
        </div>
        <FieldError>{error}</FieldError>
      </FieldGroup>
    </ConnectModal>
  );
}

interface SpaceMemberRow {
  userId: string;
  role: 'manager' | 'member';
  displayName?: string;
}

export function ManageSpaceDialog({
  space,
  nav,
  data,
  command,
  onChanged,
  onClose,
}: {
  space: NavSpace;
  nav: NavSnapshot;
  data: WorkspaceData;
  command: Command;
  onChanged: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [name, setName] = useState(space.name);
  const [icon, setIcon] = useState(space.icon ?? '');
  const [category, setCategory] = useState('');
  const [members, setMembers] = useState<SpaceMemberRow[]>([]);
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useAlive();
  const root = spacePath(space.id);
  const categories: NavCategory[] = nav.categories
    .filter((c) => c.spaceId === space.id)
    .sort(compareCategories);
  const loadMembers = async () => {
    const result = await command<{ members: SpaceMemberRow[] }>(
      spaceMembersPath(space.id),
      undefined,
      'GET',
    );
    if (alive.current) setMembers(Array.isArray(result?.members) ? result.members : []);
  };
  useEffect(() => {
    void loadMembers().catch((e) => alive.current && setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [space.id]);
  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      await onChanged();
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const colleagues = useEverybody(data.company.id, data.people).people;
  const personName = (id: string, fallback?: string) =>
    [...data.people, ...colleagues].find((p) => p.id === id)?.name ?? fallback ?? 'Former member';
  const move = (index: number, delta: -1 | 1) => {
    const patches = categorySwap(space.id, categories, index, delta);
    if (!patches.length) return;
    void run(async () => {
      for (const p of patches) await command(p.path, p.body, 'PATCH');
    });
  };
  return (
    <Modal
      open
      wide
      title={`Manage ${space.name}`}
      description="Space details, categories and members."
      onClose={onClose}
    >
      <div className="connect-dialog-body connect-space-manage">
        <section aria-label="Space details">
          <Label>
            Space name
            <Input
              maxLength={80}
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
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
            disabled={busy || !name.trim()}
            onClick={() =>
              void run(() =>
                command(
                  root,
                  { expectedVersion: space.version ?? 1, name: name.trim(), icon },
                  'PATCH',
                ),
              )
            }
          >
            Save space
          </Button>
        </section>
        <section aria-label="Categories">
          <h3>Categories</h3>
          <ul className="connect-space-categories">
            {categories.map((c, i) => (
              <li key={c.id}>
                <span>{c.name}</span>
                <Button
                  className="connect-icon"
                  aria-label={`Move ${c.name} up`}
                  disabled={busy || i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={15} />
                </Button>
                <Button
                  className="connect-icon"
                  aria-label={`Move ${c.name} down`}
                  disabled={busy || i === categories.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={15} />
                </Button>
                <Button
                  className="connect-icon"
                  aria-label={`Delete category ${c.name}`}
                  disabled={busy}
                  onClick={() =>
                    void run(() => command(categoryDeletePath(space.id, c), undefined, 'DELETE'))
                  }
                >
                  <Trash2 size={15} />
                </Button>
              </li>
            ))}
            {categories.length === 0 && (
              <li className="connect-hint">No categories yet. Channels show under the space.</li>
            )}
          </ul>
          <Label>
            New category
            <Input
              maxLength={80}
              value={category}
              disabled={busy}
              onChange={(e) => setCategory(e.target.value)}
            />
          </Label>
          <Button
            disabled={busy || !category.trim()}
            onClick={() =>
              void run(async () => {
                await command(spaceCategoriesPath(space.id), { name: category.trim() });
                if (alive.current) setCategory('');
              })
            }
          >
            Add category
          </Button>
        </section>
        <section aria-label="Space members">
          <h3>Members</h3>
          <ul className="connect-space-members">
            {members.map((m) => (
              <li key={m.userId}>
                <Avatar name={personName(m.userId, m.displayName)} />
                <span>
                  {personName(m.userId, m.displayName)} · {m.role}
                </span>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await command(spaceMembersPath(space.id), {
                        userId: m.userId,
                        role: m.role === 'manager' ? 'member' : 'manager',
                        active: true,
                      });
                      await loadMembers();
                    })
                  }
                >
                  {m.role === 'manager' ? 'Make member' : 'Make manager'}
                </Button>
                <Button
                  disabled={busy}
                  aria-label={`Remove ${personName(m.userId, m.displayName)} from the space`}
                  onClick={() =>
                    void run(async () => {
                      await command(spaceMembersPath(space.id), {
                        userId: m.userId,
                        role: m.role,
                        active: false,
                      });
                      await loadMembers();
                    })
                  }
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <Label>
            Add a member
            <WorkspaceSelect aria-label="Add a member" value={adding} onValueChange={setAdding}>
              <SelectOption value="">Choose an active person</SelectOption>
              {colleagues
                .filter((p) => !members.some((m) => m.userId === p.id))
                .map((p) => (
                  <SelectOption key={p.id} value={p.id}>
                    {p.name}
                  </SelectOption>
                ))}
            </WorkspaceSelect>
          </Label>
          <Button
            disabled={busy || !adding}
            onClick={() =>
              void run(async () => {
                await command(spaceMembersPath(space.id), {
                  userId: adding,
                  role: 'member',
                  active: true,
                });
                if (alive.current) setAdding('');
                await loadMembers();
              })
            }
          >
            Add member
          </Button>
        </section>
        {error && (
          <p role="alert" className="connect-error">
            {error}
          </p>
        )}
        <div className="connect-dialog-footer">
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await command(
                  root,
                  { expectedVersion: space.version ?? 1, archived: true },
                  'PATCH',
                );
                onClose();
              })
            }
          >
            Archive space
          </Button>
        </div>
      </div>
    </Modal>
  );
}
