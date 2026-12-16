// T019 (review item 5, mobile parity): create and manage project, department
// and team spaces and their categories, as the web dialogs do. The request
// shapes come from the shared helpers; the server enforces every right again.
import { useEffect, useRef, useState } from "react";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, PersonAvatar, Sheet, ui } from "./ConnectUI";
import { client } from "./client";
import { useWorkspace } from "./Workspace";
import { colors } from "./mobileTheme";
import { connectStyle } from "./ConnectPresentation";
import {
  SPACE_KIND_LABELS,
  SPACES_PATH,
  categoryDeletePath,
  categorySwap,
  compareCategories,
  createSpaceBody,
  spaceCategoriesPath,
  spaceDraftReady,
  spaceMembersPath,
  spacePath,
  type NavCategory,
  type NavSnapshot,
  type NavSpace,
  type SpaceKind,
} from "../../shared/communication/spaces";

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

/** Company-scoped request (the shared paths are relative to the company). */
function useCompanyRequest() {
  const w = useWorkspace();
  return <T,>(path: string, method?: string, body?: unknown) =>
    client.request<T>(`/companies/${w.company}${path}`, method, body);
}

export function CreateSpaceSheet({
  onCreated,
  onClose,
}: {
  onCreated: (space: NavSpace) => void;
  onClose: () => void;
}) {
  const w = useWorkspace();
  const request = useCompanyRequest();
  const [kind, setKind] = useState<SpaceKind>("team");
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("");
  const [projectId, setProjectId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useAlive();
  const people = (w.work?.people ?? []).filter((p) => p.active && p.id !== w.session?.user.id);
  const draft = { kind, name, icon, memberIds: ids, projectId, departmentId };
  const ready = spaceDraftReady(draft);
  async function create() {
    if (busy || !ready) return;
    setBusy(true);
    setError("");
    try {
      const result = await request<{ space: NavSpace }>(SPACES_PATH, "POST", createSpaceBody(draft));
      if (alive.current) onCreated(result.space);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return (
    <Sheet
      busy={busy}
      title="New space"
      onClose={onClose}
      footer={
        <Action primary busy={busy} title="Create space" disabled={!ready} onPress={() => void create()} />
      }
    >
      <Text style={ui.subtitle}>
        Group the channels of a project, a department or a team. Each channel keeps its own members.
      </Text>
      <Box style={ui.row}>
        {(["team", "project", "department"] as const).map((value) => (
          <Action
            key={value}
            title={SPACE_KIND_LABELS[value]}
            selected={kind === value}
            disabled={busy}
            onPress={() => setKind(value)}
          />
        ))}
      </Box>
      {kind === "project" && (
        <Box style={connectStyle.field}>
          <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Project</Text>
          {(w.work?.projects ?? []).map((p) => (
            <Action
              key={p.id}
              title={p.name}
              selected={projectId === p.id}
              disabled={busy}
              onPress={() => {
                setProjectId(p.id);
                if (!name) setName(p.name);
              }}
            />
          ))}
        </Box>
      )}
      {kind === "department" && (
        <Box style={connectStyle.field}>
          <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Department</Text>
          {(w.work?.departments ?? []).map((d) => (
            <Action
              key={d.id}
              title={d.name}
              selected={departmentId === d.id}
              disabled={busy}
              onPress={() => {
                setDepartmentId(d.id);
                if (!name) setName(d.name);
              }}
            />
          ))}
        </Box>
      )}
      <Box style={connectStyle.field}>
        <Text style={connectStyle.sectionTitle}>Space name</Text>
        <TextInput
          placeholderTextColor={colors.secondary}
          accessibilityLabel="Space name"
          placeholder="e.g. Apollo launch"
          maxLength={80}
          style={[ui.input, connectStyle.search]}
          editable={!busy}
          value={name}
          onChangeText={setName}
        />
        <TextInput
          placeholderTextColor={colors.secondary}
          accessibilityLabel="Space icon"
          placeholder="Icon (one emoji, optional)"
          maxLength={12}
          style={[ui.input, connectStyle.search]}
          editable={!busy}
          value={icon}
          onChangeText={(v: string) => setIcon(v.trim())}
        />
      </Box>
      <Text style={ui.subtitle}>
        {kind === "team"
          ? "Choose the members. You manage the space."
          : `People of the ${kind} join automatically. You can add others.`}
      </Text>
      {people.map((p) => (
        <Action
          key={p.id}
          title={p.name}
          accessibilityLabel={`${ids.includes(p.id) ? "Remove" : "Add"} ${p.name}`}
          selected={ids.includes(p.id)}
          disabled={busy}
          onPress={() =>
            setIds((old) => (old.includes(p.id) ? old.filter((id) => id !== p.id) : [...old, p.id]))
          }
        />
      ))}
      {!!error && (
        <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={ui.error}>
          {error}
        </Text>
      )}
    </Sheet>
  );
}

interface SpaceMemberRow {
  userId: string;
  role: "manager" | "member";
  displayName?: string;
}

export function ManageSpaceSheet({
  space,
  nav,
  onChanged,
  onClose,
}: {
  space: NavSpace;
  nav: NavSnapshot;
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const w = useWorkspace();
  const request = useCompanyRequest();
  const [name, setName] = useState(space.name);
  const [icon, setIcon] = useState(space.icon ?? "");
  const [category, setCategory] = useState("");
  const [members, setMembers] = useState<SpaceMemberRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useAlive();
  const categories: NavCategory[] = nav.categories
    .filter((c) => c.spaceId === space.id)
    .sort(compareCategories);
  const people = w.work?.people ?? [];
  const personName = (id: string, fallback?: string) =>
    people.find((p) => p.id === id)?.name ?? fallback ?? "Former member";
  async function loadMembers() {
    const result = await request<{ members: SpaceMemberRow[] }>(spaceMembersPath(space.id));
    if (alive.current) setMembers(Array.isArray(result?.members) ? result.members : []);
  }
  useEffect(() => {
    void loadMembers().catch((e) => alive.current && setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [space.id]);
  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      await onChanged();
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const member = (userId: string, role: "manager" | "member", active: boolean) =>
    run(async () => {
      await request(spaceMembersPath(space.id), "POST", { userId, role, active });
      await loadMembers();
    });
  function move(index: number, delta: -1 | 1) {
    const patches = categorySwap(space.id, categories, index, delta);
    if (!patches.length) return;
    void run(async () => {
      for (const p of patches) await request(p.path, "PATCH", p.body);
    });
  }
  return (
    <Sheet busy={busy} title={`Manage ${space.name}`} onClose={onClose}>
      <Box style={connectStyle.field}>
        <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Space details</Text>
        <TextInput
          placeholderTextColor={colors.secondary}
          accessibilityLabel="Space name"
          maxLength={80}
          style={[ui.input, connectStyle.search]}
          editable={!busy}
          value={name}
          onChangeText={setName}
        />
        <TextInput
          placeholderTextColor={colors.secondary}
          accessibilityLabel="Space icon"
          placeholder="Icon (one emoji)"
          maxLength={12}
          style={[ui.input, connectStyle.search]}
          editable={!busy}
          value={icon}
          onChangeText={(v: string) => setIcon(v.trim())}
        />
        <Action
          title="Save space"
          disabled={busy || !name.trim()}
          onPress={() =>
            void run(() =>
              request(spacePath(space.id), "PATCH", {
                expectedVersion: space.version ?? 1,
                name: name.trim(),
                icon,
              }),
            )
          }
        />
      </Box>
      <Box style={connectStyle.field}>
        <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Categories</Text>
        {categories.length === 0 && (
          <Text style={ui.subtitle}>No categories yet. Channels show under the space.</Text>
        )}
        {categories.map((c, i) => (
          <Box key={c.id} style={ui.row}>
            <Text style={ui.body}>{c.name}</Text>
            <Action
              quiet
              title="Up"
              accessibilityLabel={`Move ${c.name} up`}
              disabled={busy || i === 0}
              onPress={() => move(i, -1)}
            />
            <Action
              quiet
              title="Down"
              accessibilityLabel={`Move ${c.name} down`}
              disabled={busy || i === categories.length - 1}
              onPress={() => move(i, 1)}
            />
            <Action
              quiet
              title="Delete"
              accessibilityLabel={`Delete category ${c.name}`}
              disabled={busy}
              onPress={() => void run(() => request(categoryDeletePath(space.id, c), "DELETE"))}
            />
          </Box>
        ))}
        <TextInput
          placeholderTextColor={colors.secondary}
          accessibilityLabel="New category"
          placeholder="New category"
          maxLength={80}
          style={[ui.input, connectStyle.search]}
          editable={!busy}
          value={category}
          onChangeText={setCategory}
        />
        <Action
          title="Add category"
          disabled={busy || !category.trim()}
          onPress={() =>
            void run(async () => {
              await request(spaceCategoriesPath(space.id), "POST", { name: category.trim() });
              if (alive.current) setCategory("");
            })
          }
        />
      </Box>
      <Box style={connectStyle.field}>
        <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Members</Text>
        {members.map((m) => {
          const label = personName(m.userId, m.displayName);
          return (
            <Box key={m.userId} style={ui.row}>
              <PersonAvatar name={label} />
              <Text style={ui.body}>{`${label} · ${m.role}`}</Text>
              <Action
                quiet
                title={m.role === "manager" ? "Make member" : "Make manager"}
                accessibilityLabel={`${m.role === "manager" ? "Make member" : "Make manager"}: ${label}`}
                disabled={busy}
                onPress={() => void member(m.userId, m.role === "manager" ? "member" : "manager", true)}
              />
              <Action
                quiet
                title="Remove"
                accessibilityLabel={`Remove ${label} from the space`}
                disabled={busy}
                onPress={() => void member(m.userId, m.role, false)}
              />
            </Box>
          );
        })}
        <Text style={connectStyle.sectionTitle}>Add a member</Text>
        {people
          .filter((p) => p.active && !members.some((m) => m.userId === p.id))
          .map((p) => (
            <Action
              key={p.id}
              title={`Add ${p.name}`}
              disabled={busy}
              onPress={() => void member(p.id, "member", true)}
            />
          ))}
      </Box>
      {!!error && (
        <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={ui.error}>
          {error}
        </Text>
      )}
      <Action
        title="Archive space"
        disabled={busy}
        onPress={() =>
          void run(async () => {
            await request(spacePath(space.id), "PATCH", {
              expectedVersion: space.version ?? 1,
              archived: true,
            });
            onClose();
          })
        }
      />
    </Sheet>
  );
}
