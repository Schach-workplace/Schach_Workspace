// No drawing: follows NewTask
// M7-T17.4 (G-CHAT-C02): makes a space for a project, a department or a team, and changes it: name, sign, people,
// categories, archive.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  createSpaceBody,
  SPACE_KIND_LABELS,
  spacePath,
  SPACES_PATH,
  type NavSpace,
  type SpaceDraft,
  type SpaceKind,
} from "../../../../../shared/communication/spaces";
import { client } from "../../../client";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field, FieldFrame } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { PersonPicker } from "../../../ui/PersonPicker";
import { ScreenState } from "../../../ui/ScreenState";
import { SelectField } from "../../../ui/SelectField";
import { space as gap } from "../../../ui/theme";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { notAvailableText } from "../../shell/accessRule";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useEverybody } from "../../meetings/useCompanyPeople";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { NoRight } from "../settings/RoomState";
import { failedMessage, isConflict, useSend } from "../settings/sending";
import { SpaceCategories } from "./SpaceCategories";
import { SpacePeople } from "./SpacePeople";
import { useSpace, type SpaceState } from "./useSpace";

export type SpaceEditScreenProps = { id?: string }; // without it: a new space

const pageFor = (id: string | undefined) => ({
  page: "/chat/space",
  title: id ? "Space" : "New space",
  offlineTitle: "A space needs internet",
});
const KINDS: readonly { value: SpaceKind; label: string }[] = [
  { value: "project", label: SPACE_KIND_LABELS.project },
  { value: "department", label: SPACE_KIND_LABELS.department },
  { value: "team", label: SPACE_KIND_LABELS.team },
];

export function SpaceEditScreen({ id }: SpaceEditScreenProps) {
  const w = useWorkspace();
  const data = useSpace(id);
  const [round, setRound] = useState(0);
  const [changed, setChanged] = useState(false); // by somebody else, while this page was open
  const page = pageFor(id);

  if (data.state === "loading")
    return (
      <PageFrame {...page}>
        <Loading label="Loading the space" />
      </PageFrame>
    );
  if (data.state === "failed")
    return (
      <PageFrame {...page}>
        <ScreenState
          icon={icons.failed}
          title="We could not load this"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: () => void data.reload() }}
        />
      </PageFrame>
    );
  const key = [w.company, w.session?.user.id, w.policyEpoch, id, round].join(":");
  if (!id)
    return data.canCreate ? (
      <NewSpace key={key} root={data.root} />
    ) : (
      <PageFrame {...page}>
        <NoRight detail="Only leaders of your company can make a space." />
      </PageFrame>
    );
  if (!data.space)
    return (
      <PageFrame {...page}>
        <ScreenState icon={icons.lock} title="Space not available" detail={notAvailableText} />
      </PageFrame>
    );
  if (!data.space.canManage)
    return (
      <PageFrame {...page} subtitle={data.space.name}>
        <NoRight detail="Only the managers of this space can change it." />
      </PageFrame>
    );
  return (
    <ChangeSpace
      key={key}
      space={data.space}
      data={data}
      changedByOthers={changed}
      onAgain={(byOthers) => {
        setChanged(byOthers);
        setRound((old) => old + 1);
      }}
    />
  );
}

function useOnline() {
  const { strip } = useConnection();
  const say = useMessage();
  return (title: string) => {
    if (!phoneOffline(strip)) return true;
    say({ kind: "failed", title, detail: "You are offline. Try again when you have internet." });
    return false;
  };
}

const EMPTY: SpaceDraft = { kind: "project", name: "", icon: "", memberIds: [], projectId: "", departmentId: "" };

function newSpaceProblem(draft: SpaceDraft) {
  if (draft.kind === "project" && !draft.projectId)
    return { field: "project", note: "Project is missing", text: "Choose the project of this space." };
  if (draft.kind === "department" && !draft.departmentId)
    return { field: "department", note: "Department is missing", text: "Choose the department of this space." };
  return draft.name.trim() ? null : { field: "name", note: "Name is missing", text: "Give the space a name." };
}

function NewSpace({ root }: { root: string }) {
  const w = useWorkspace();
  const say = useMessage();
  const online = useOnline();
  const { busy, send } = useSend();
  const [draft, setDraft] = useState(EMPTY);
  const [description, setDescription] = useState("");
  const [tried, setTried] = useState(false);
  const [refusal, setRefusal] = useState("");
  const [choosing, setChoosing] = useState(false);
  const typed = !!description.trim() || JSON.stringify(draft) !== JSON.stringify(EMPTY);
  const { freePage, question } = useLeaveQuestion(typed, () => undefined);

  const problem = newSpaceProblem(draft);
  const project = draft.kind === "project";
  const places: readonly { id: string; name: string }[] = (project ? w.work?.projects : w.work?.departments) ?? [];
  const colleagues = useEverybody(w.company, w.work?.people, w.session?.user.id);
  const placeId = project ? draft.projectId : draft.departmentId;
  const set = (values: Partial<SpaceDraft>) => {
    if (busy) return;
    setRefusal("");
    setDraft((old) => ({ ...old, ...values }));
  };
  const errorOf = (field: string) => (tried && problem?.field === field ? problem.text : undefined);

  async function create() {
    if (problem) {
      setTried(true);
      say({ kind: "missing", title: problem.note, detail: problem.text });
      return;
    }
    if (!online("Space not made")) return;
    const answer = await send("create", () =>
      client.request<{ space?: NavSpace }>(root + SPACES_PATH, "POST", {
        ...createSpaceBody(draft),
        description: description.trim(),
      }),
    );
    if (!answer) return;
    if (!answer.ok) {
      const message = failedMessage(answer.error, "Space not made");
      setRefusal(message.detail ?? message.title);
      say(message);
      return;
    }
    say({ kind: "done", title: "Space made", detail: draft.name.trim() });
    freePage();
    const id = answer.value.space?.id;
    // Its people and categories come next
    if (id) router.replace({ pathname: "/chat/space", params: { id, company: w.company } });
    else if (router.canGoBack()) router.back();
  }

  return (
    <PageFrame
      {...pageFor(undefined)}
      testID="space-form"
      strip={
        <ActionStrip note={problem?.note ?? "Ready to create"} noteIcon={icons.record}>
          <Button
            label="Create"
            kind="primary"
            icon={icons.check}
            busy={!!busy}
            busyLabel="Creating…"
            spokenLabel="Create space"
            testID="space-create"
            onPress={() => void create()}
          />
        </ActionStrip>
      }
    >
      <View style={styles.all}>
        {refusal ? <Notice kind="red" text={refusal} /> : null}
        <FieldFrame label="This space is for a" loose>
          <ChoiceSwitch
            label="This space is for a"
            options={KINDS}
            value={draft.kind}
            onChange={(kind) => set({ kind, projectId: "", departmentId: "" })}
          />
        </FieldFrame>
        {draft.kind === "team" ? null : (
          <SelectField
            label={SPACE_KIND_LABELS[draft.kind]}
            required
            icon={project ? icons.projects : icons.place}
            value={places.find(({ id }) => id === placeId)?.name}
            error={errorOf(draft.kind)}
            onPress={() => setChoosing(true)}
          />
        )}
        <Field
          label="Name"
          required
          maxLength={80}
          value={draft.name}
          onChangeText={(name) => set({ name })}
          error={errorOf("name")}
          testID="space-name"
        />
        <Field
          label="Picture sign"
          help="One emoji. It stands before the name."
          maxLength={12}
          value={draft.icon}
          onChangeText={(icon) => set({ icon: icon.replace(/\s/g, "") })}
        />
        <Field label="Description" multiline maxLength={500} value={description} onChangeText={setDescription} />
        <PersonPicker
          label="People"
          icon={icons.people}
          multiple
          help={draft.kind === "team" ? undefined : `The people of the ${draft.kind} come in by themselves.`}
          people={colleagues.people.map(({ id, name, title }) => ({ id, name, detail: title || undefined }))}
          value={draft.memberIds}
          onChange={(memberIds) => set({ memberIds })}
        />
      </View>
      <TaskChoiceSheet
        open={choosing}
        title={project ? "Project" : "Department"}
        search={project ? "Find a project" : "Find a department"}
        choices={places.map(({ id, name }) => ({ id, label: name }))}
        value={placeId ? [placeId] : []}
        onChange={([id = ""]) => {
          const name = places.find((one) => one.id === id)?.name ?? "";
          // Most spaces have the name of their project
          set({ ...(project ? { projectId: id } : { departmentId: id }), name: draft.name.trim() ? draft.name : name.slice(0, 80) });
        }}
        onClose={() => setChoosing(false)}
      />
      {question}
    </PageFrame>
  );
}

type ChangeSpaceProps = {
  space: NavSpace;
  data: SpaceState;
  changedByOthers: boolean;
  onAgain: (byOthers: boolean) => void; // starts with the state that was just read
};

function ChangeSpace({ space: now, data, changedByOthers, onAgain }: ChangeSpaceProps) {
  const w = useWorkspace();
  const say = useMessage();
  const online = useOnline();
  const { busy, send } = useSend();
  const [space] = useState(now); // read once: a newer version must not change the fields while somebody types
  const [name, setName] = useState(space.name);
  const [icon, setIcon] = useState(space.icon ?? "");
  const [description, setDescription] = useState(space.description ?? "");
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);

  const changes: Record<string, unknown> = {
    ...(name.trim() !== space.name ? { name: name.trim() } : {}),
    ...(icon !== (space.icon ?? "") ? { icon } : {}),
    ...(description.trim() !== (space.description ?? "").trim() ? { description: description.trim() } : {}),
  };
  const dirty = Object.keys(changes).length > 0;
  const { freePage, question } = useLeaveQuestion(dirty, () => undefined);

  /** True when the server took it. */
  async function patch(what: "save" | "archive", body: Record<string, unknown>, title: string) {
    const answer = await send(what, () =>
      client.request(data.root + spacePath(space.id), "PATCH", { expectedVersion: space.version ?? 1, ...body }),
    );
    if (!answer) return false;
    setAsking(false);
    if (answer.ok) return true;
    if (isConflict(answer.error) && (await data.reload())) onAgain(true);
    else say(failedMessage(answer.error, title));
    return false;
  }
  async function save() {
    if (!name.trim()) {
      setTried(true);
      say({ kind: "missing", title: "Name is missing", detail: "Give the space a name." });
      return;
    }
    if (!dirty) {
      say({ kind: "missing", title: "Nothing changed yet", detail: "Change something first, then save." });
      return;
    }
    if (!online("Not saved yet") || !(await patch("save", changes, "Not saved yet"))) return;
    say({ kind: "done", title: "Space saved" });
    freePage();
    if (router.canGoBack()) router.back();
    else router.dismissTo({ pathname: "/chat/spaces", params: { company: w.company } });
  }
  async function archive() {
    const archived = !space.archived;
    const title = archived ? "Space not archived" : "Space not opened";
    if (!online(title) || !(await patch("archive", { archived }, title))) return;
    say({ kind: "done", title: archived ? "Space archived" : "Space is open again" });
    if (await data.reload()) onAgain(false);
  }

  const frame = { ...pageFor(space.id), subtitle: SPACE_KIND_LABELS[space.kind] };
  const archiveQuestion = (
    <ConfirmSheet
      open={asking}
      title={space.archived ? "Open this space again?" : "Archive this space?"}
      detail={
        space.archived
          ? "It stands in the list again, with its channels."
          : "It goes out of the list. Its channels stay and stand under Channels. You can open it again."
      }
      confirmLabel={space.archived ? "Open again" : "Archive space"}
      confirmIcon={space.archived ? icons.undo : icons.history}
      danger={!space.archived}
      busy={busy === "archive"}
      busyLabel={space.archived ? "Opening…" : "Archiving…"}
      onConfirm={() => void archive()}
      onClose={() => setAsking(false)}
    />
  );
  if (space.archived)
    return (
      <PageFrame {...frame}>
        <View style={styles.all}>
          <Notice icon={icons.history} text={`${space.name} is archived. Open it again to change it.`} />
          <Button
            label="Open again"
            kind="primary"
            icon={icons.undo}
            style={styles.left}
            testID="space-archive"
            onPress={() => setAsking(true)}
          />
        </View>
        {archiveQuestion}
      </PageFrame>
    );

  return (
    <PageFrame
      {...frame}
      testID="space-form"
      strip={
        <ActionStrip
          note={name.trim() ? (dirty ? "Ready to save" : "Nothing changed yet") : "Name is missing"}
          noteIcon={icons.record}
        >
          <Button
            label="Save"
            kind="primary"
            icon={icons.check}
            busy={busy === "save"}
            busyLabel="Saving…"
            spokenLabel="Save space"
            testID="space-save"
            onPress={() => void save()}
          />
        </ActionStrip>
      }
    >
      <View style={styles.all}>
        {changedByOthers ? (
          <Notice
            kind="red"
            text="Someone changed this space at the same time. This is the new state. Make your change again, then save."
          />
        ) : null}
        <Field
          label="Name"
          required
          maxLength={80}
          value={name}
          onChangeText={setName}
          error={tried && !name.trim() ? "Give the space a name." : undefined}
          testID="space-name"
        />
        <Field
          label="Picture sign"
          help="One emoji. It stands before the name."
          maxLength={12}
          value={icon}
          onChangeText={(next) => setIcon(next.replace(/\s/g, ""))}
        />
        <Field label="Description" multiline maxLength={500} value={description} onChangeText={setDescription} />
      </View>
      <SpacePeople spaceId={space.id} data={data} />
      <SpaceCategories spaceId={space.id} data={data} />
      <View style={styles.all}>
        <Button
          label="Archive space"
          icon={icons.history}
          style={styles.left}
          testID="space-archive"
          onPress={() => {
            if (dirty)
              say({ kind: "missing", title: "Save your changes first", detail: "Then you can archive the space." });
            else setAsking(true);
          }}
        />
      </View>
      {archiveQuestion}
      {question}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  all: { paddingTop: gap.lg, paddingHorizontal: gap.lg, paddingBottom: gap.xxl, gap: gap.fields },
  left: { alignSelf: "flex-start" },
});
