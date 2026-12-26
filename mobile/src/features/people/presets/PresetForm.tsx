// No drawing: follows NewExpense
// M11-T14.3 (G-PEOPLE-06): a new preset, or a change of one. The rules are in usePresets.
import { router } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { grantableRoles } from "../../../invitationRules";
import type { PeopleContext, PeoplePreset } from "../../../people";
import { capacityValid } from "../../../peopleCapacity";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { StatusWord } from "../../../ui/StatusWord";
import { color, space, text } from "../../../ui/theme";
import { Tick } from "../../../ui/Tick";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { WorkData } from "../../shell/workspaceTypes";
import { AccessFields, hoursText } from "../add/AccessFields";
import { blankPreset, usePresets } from "./usePresets";

const MOST_TASKS = 20;

export type PresetFormProps = { presetId: string; work: WorkData }; // "": a new one

export function PresetForm({ presetId, work }: PresetFormProps) {
  const { company } = useWorkspace();
  const { strip } = useConnection();
  const say = useMessage();
  const form = usePresets();
  const { context, list, templates, taskTemplates, draft, setDraft, attempt, busy, typed } = form;
  const unknown = !!attempt && !busy;
  const { freePage, question } = useLeaveQuestion(typed && !unknown, form.discard);
  // The names and lists stay while the access is checked again
  const [lists, setLists] = useState<PeopleContext | undefined>(context.data);
  if (context.data && context.data !== lists) setLists(context.data);
  const read = list.data?.items.find(({ id }) => id === presetId);
  const [item, setItem] = useState<PeoplePreset | undefined>(read);
  if (read && read !== item) setItem(read);
  const [tried, setTried] = useState(false); // Save was pressed: now also show what is missing
  const [changed, setChanged] = useState(false);
  const [throwing, setThrowing] = useState(false);
  const nameField = useRef<TextInputInstance>(null);

  function leave() {
    if (router.canGoBack()) router.back();
    else router.dismissTo({ pathname: "/people/presets", params: { company } });
  }
  /** While an answer is missing, the same data goes out again. */
  async function send(next: Partial<PeoplePreset>, done: string) {
    if (phoneOffline(strip)) {
      say({ kind: "failed", title: "No internet", detail: "Your text stays here." });
      return;
    }
    if (!form.ready) {
      say({ kind: "info", title: "We are checking your access", detail: "Try again in a moment." });
      return;
    }
    const answer = await form.save(next);
    if (!answer) return;
    if (answer.kind === "saved") {
      say({ kind: "done", title: done });
      freePage();
      leave();
    } else if (answer.kind === "changed") {
      setChanged(true);
      say({ kind: "info", title: "Somebody changed this preset", detail: "Load it again. Nothing was saved." });
    } else if (answer.kind === "lost")
      say({ kind: "failed", title: "We do not know if it was saved", detail: "Check again is safe." });
    else
      say({
        kind: "failed",
        title: "Nothing was saved",
        detail: (answer.error instanceof Error && answer.error.message) || "Try again in a moment.",
      });
  }
  const title = presetId ? "Preset" : "New preset";
  const frame = { page: "/people/presets", title, offlineTitle: "A preset needs internet", onBack: leave };

  if (unknown)
    return (
      <PageFrame
        {...frame}
        strip={
          <ActionStrip note="No answer yet" noteIcon={icons.record}>
            <Button label="Discard" icon={icons.close} onPress={() => setThrowing(true)} />
            <Button
              kind="primary"
              label="Check again"
              icon={icons.retry}
              onPress={() => void send({}, "Preset saved")}
            />
          </ActionStrip>
        }
      >
        <ScreenState
          icon={icons.question}
          title="We do not know if it was saved"
          detail="The answer did not come. Check again is safe: the preset is never saved twice."
        />
        <ConfirmSheet
          open={throwing}
          title="Discard this?"
          detail="The preset may be saved already. Look at the list before you write it again."
          confirmLabel="Discard"
          confirmIcon={icons.close}
          danger
          onConfirm={() => {
            setThrowing(false);
            form.abandon();
          }}
          onClose={() => setThrowing(false)}
        />
      </PageFrame>
    );

  const failed = context.error ? context : list.error ? list : null;
  if (form.refused || (failed && (!lists || (presetId && !item))))
    return (
      <PageFrame {...frame}>
        <ScreenState
          icon={form.refused ? icons.lock : icons.failed}
          title={form.refused ? "You cannot change presets now" : "We could not load the preset"}
          detail={form.refused ? "Your access may have changed." : "Check your internet, then try again."}
          action={{
            label: "Try again",
            icon: icons.retry,
            onPress: () => {
              context.retry();
              list.retry();
            },
          }}
        />
      </PageFrame>
    );
  if (!lists || (presetId && !item && !list.ready))
    return (
      <PageFrame {...frame}>
        <Loading label="Loading the preset" />
      </PageFrame>
    );
  if (presetId && !item)
    return (
      <PageFrame {...frame}>
        <ScreenState
          icon={icons.template}
          title="This preset is not available any more"
          detail="Choose another one in the list."
          action={{ label: "Back to the list", onPress: leave }}
        />
      </PageFrame>
    );

  // The typed words, or what the server has
  const fields = draft.id === presetId && (typed || !item) ? draft : (item ?? blankPreset());
  const set = (patch: Partial<PeoplePreset>) => {
    if (!busy) setDraft({ ...fields, ...patch });
  };
  const nameError = fields.name.trim() ? undefined : "Give the preset a name.";
  const tooMany = fields.templateIds.length > MOST_TASKS;
  const problems = [
    ...(nameError ? [{ note: "Name is missing", text: nameError }] : []),
    ...(capacityValid(fields.membership) ? [] : [{ note: "Hours are missing", text: hoursText }]),
    ...(tooMany ? [{ note: "Too many first tasks", text: `Choose at most ${MOST_TASKS}.` }] : []),
  ];
  // Templates that are gone would be refused by the server
  const gone = templates.ready
    ? fields.templateIds.filter((id) => !taskTemplates.some((template) => template.id === id))
    : [];

  function save(change: Partial<PeoplePreset> = {}, done = "Preset saved") {
    const [first] = problems;
    if (first) {
      setTried(true);
      if (nameError) nameField.current?.focus();
      say({ kind: "missing", title: first.note, detail: first.text });
    } else if (changed)
      say({ kind: "missing", title: "Somebody changed this preset", detail: "Look at the red box above first." });
    else void send({ ...fields, ...change }, done);
  }

  const grantable = grantableRoles(work.me.role);
  return (
    <PageFrame
      {...frame}
      testID="preset-form"
      strip={
        <ActionStrip note={busy ? "Saving the preset" : (problems[0]?.note ?? "Ready to save")} noteIcon={icons.record}>
          <Button
            kind="primary"
            label="Save"
            icon={icons.check}
            busy={busy}
            busyLabel="Saving…"
            testID="preset-save"
            onPress={() => save()}
          />
        </ActionStrip>
      }
    >
      <View style={styles.form}>
        {changed ? (
          <Notice
            kind="red"
            text="Somebody else changed this preset meanwhile. Load it again. What you typed is lost then."
            action={{
              label: "Load again",
              onPress: () => {
                form.discard();
                setChanged(false);
                list.retry();
              },
            }}
          />
        ) : null}
        {item?.archived ? <StatusWord of="archived" withIcon /> : null}
        <Field
          ref={nameField}
          label="Name"
          required
          placeholder="Site engineer"
          maxLength={160}
          value={fields.name}
          onChangeText={(name) => set({ name })}
          editable={!busy}
          error={tried ? nameError : undefined}
          testID="preset-name"
        />
        <Field
          label="Description"
          multiline
          maxLength={4000}
          value={fields.description}
          onChangeText={(description) => set({ description })}
          editable={!busy}
          testID="preset-description"
        />
        <AccessFields
          value={fields.membership}
          onChange={(patch) => set({ membership: { ...fields.membership, ...patch } })}
          roles={lists.roles.filter((role) => grantable.includes(role))}
          departments={lists.departments}
          managers={lists.people
            .filter((person) => person.active)
            .map((person) => ({
              id: person.id,
              name: person.id === work.me.id ? `${person.name} (you)` : person.name,
              detail: person.employeeId || person.email,
            }))}
          editable={!busy}
        />
        <View style={styles.tasks}>
          <Text accessibilityRole="header" style={styles.heading}>
            First tasks
          </Text>
          {templates.error ? (
            <Notice
              kind="red"
              text="The task templates could not be loaded."
              action={{ label: "Try again", onPress: templates.retry }}
            />
          ) : !templates.ready ? (
            <Loading label="Loading the task templates" />
          ) : taskTemplates.length ? (
            <Card flush>
              {taskTemplates.map(({ id, name }) => (
                <Tick
                  key={id}
                  label={name}
                  on={fields.templateIds.includes(id)}
                  onChange={(on) =>
                    set({ templateIds: on ? [...fields.templateIds, id] : fields.templateIds.filter((one) => one !== id) })
                  }
                />
              ))}
            </Card>
          ) : (
            <Text style={styles.help}>There are no task templates yet.</Text>
          )}
          {gone.length ? (
            <Notice
              kind="red"
              text={`${gone.length === 1 ? "A first task is" : `${gone.length} first tasks are`} not available any more.`}
              action={{
                label: "Take out",
                onPress: () => set({ templateIds: fields.templateIds.filter((id) => !gone.includes(id)) }),
              }}
            />
          ) : null}
        </View>
        {item ? (
          <View style={styles.archive}>
            <Text style={styles.help}>
              {item.archived ? "Nobody can choose it for a new person now." : "Archive a preset that is not needed now."}
            </Text>
            <Button
              label={item.archived ? "Use again" : "Archive"}
              icon={item.archived ? icons.undo : icons.history}
              testID="preset-archive"
              onPress={() =>
                save({ archived: !item.archived }, item.archived ? "Preset is in use again" : "Preset archived")
              }
            />
          </View>
        ) : null}
      </View>
      {question}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  form: { padding: space.lg, paddingBottom: space.xxl, gap: space.fields },
  tasks: { gap: space.near },
  heading: { ...text.section, color: color.ink },
  help: { ...text.note, color: color.sub },
  archive: { gap: space.near, alignItems: "flex-start" },
});
