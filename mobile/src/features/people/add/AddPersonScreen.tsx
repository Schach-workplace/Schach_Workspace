// No drawing: follows NewExpense
// M11-T13 (G-PEOPLE-02 to 05): add a person in four steps. The rules, the check and the password are in useAddPerson.
import { router, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { grantableRoles } from "../../../invitationRules";
import type { PeopleContext } from "../../../people";
import { capacityValid } from "../../../peopleCapacity";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SelectField } from "../../../ui/SelectField";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { WorkData } from "../../shell/workspaceTypes";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { AccessFields, hoursText, roleName } from "./AccessFields";
import { CheckPart } from "./CheckPart";
import { LeaderPage } from "./LeaderPage";
import { StartTasksPart } from "./StartTasksPart";
import { NO_NEW_ACCOUNTS, useAddPerson, type AddPersonAnswer } from "./useAddPerson";

const PAGE = { page: "/people/onboard", title: "Add person", offlineTitle: "Add person needs internet" };
const STEPS = ["Person", "Access", "First tasks", "Check"];

export function AddPersonScreen() {
  // A new person changes the access of the company, and that starts this page again. The address keeps the result
  const { added } = useLocalSearchParams<{ added?: string }>();
  return (
    <LeaderPage {...PAGE}>
      {(work) => (added ? <PersonAdded id={added} work={work} /> : <AddPersonForm work={work} />)}
    </LeaderPage>
  );
}

function PersonAdded({ id, work }: { id: string; work: WorkData }) {
  const { company } = useWorkspace();
  const person = work.people.find((one) => one.id === id);
  const toPeople = () => router.dismissTo({ pathname: "/people", params: { company } });
  return (
    <PageFrame {...PAGE} testID="person-added">
      <ScreenState
        icon={icons.done}
        title="Person added"
        detail={`${person?.name ?? "The person"} can sign in now.`}
        action={
          person
            ? {
                label: "Open person",
                onPress: () => router.replace({ pathname: "/people/[id]", params: { id, company } }),
              }
            : { label: "Back to People", onPress: toPeople }
        }
        secondAction={person ? { label: "Back to People", onPress: toPeople } : undefined}
      />
    </PageFrame>
  );
}

type Problem = { note: string; text: string };

function AddPersonForm({ work }: { work: WorkData }) {
  const { strip } = useConnection();
  const say = useMessage();
  const form = useAddPerson();
  const { context, presets, draft, setDraft, stage, setStage, presented, unknown } = form;
  // The names and lists stay while the access is checked again
  const [lists, setLists] = useState<PeopleContext | undefined>(context.data);
  if (context.data && context.data !== lists) setLists(context.data);
  const { freePage, question } = useLeaveQuestion(form.typed && !unknown, form.discard);
  const [tried, setTried] = useState(false); // Next was pressed: now also show what is missing
  const [choosing, setChoosing] = useState(false);
  const [throwing, setThrowing] = useState(false);
  const inputs = useRef<Partial<Record<"name" | "email" | "password", TextInputInstance | null>>>({});

  function tell(answer: AddPersonAnswer) {
    if (!answer || answer.kind === "done") return;
    if (answer.kind === "old")
      say({ kind: "info", title: "Something changed meanwhile", detail: "Check again before you add the person." });
    else if (answer.kind === "lost")
      say({ kind: "failed", title: "We do not know if it worked", detail: "Check again is safe." });
    else say({ kind: "failed", title: "Nothing was saved", detail: refusalText(answer.error) });
  }
  function maySend() {
    if (phoneOffline(strip)) say({ kind: "failed", title: "No internet", detail: "What you wrote stays here." });
    else if (!form.ready) say({ kind: "info", title: "We are checking your access", detail: "Try again in a moment." });
    else return true;
    return false;
  }
  async function add() {
    if (!maySend()) return;
    tell(
      await form.apply(({ userId }) => {
        freePage();
        router.setParams({ added: userId || "yes" });
      }),
    );
  }

  if (context.denied || (!lists && context.error))
    return (
      <PageFrame {...PAGE}>
        <ScreenState
          icon={context.denied ? icons.lock : icons.failed}
          title={context.denied ? "You cannot add people now" : "We could not load this page"}
          detail={context.denied ? "Your access may have changed." : "Check your internet, then try again."}
          action={{ label: "Try again", icon: icons.retry, onPress: context.retry }}
        />
      </PageFrame>
    );
  if (!lists)
    return (
      <PageFrame {...PAGE}>
        <Loading label="Loading the roles and departments" />
      </PageFrame>
    );

  if (unknown && !form.applying)
    return (
      <PageFrame
        {...PAGE}
        strip={
          <ActionStrip note="No answer yet" noteIcon={icons.record}>
            <Button label="Discard" icon={icons.close} onPress={() => setThrowing(true)} />
            <Button
              kind="primary"
              label="Check again"
              icon={icons.retry}
              testID="add-check-again"
              onPress={() => void add()}
            />
          </ActionStrip>
        }
      >
        <ScreenState
          icon={icons.question}
          title="We do not know if it worked"
          detail="The answer did not come. Check again is safe: the person is never added twice."
        />
        <ConfirmSheet
          open={throwing}
          title="Discard this?"
          detail="The person may be added already. Look at the list of people before you start again."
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

  const nameError = draft.name.trim() ? undefined : "Write the name of the person.";
  const address = draft.email.trim();
  const emailError = !address
    ? "Write the email address of the person."
    : /^[^\s@]+@[^\s@]+$/.test(address)
      ? undefined
      : "This is not an email address yet.";

  const active = presets.data?.items.filter(({ archived }) => !archived);
  const preset = active?.find(({ id }) => id === draft.presetId);
  const presetChanged = !!draft.presetId && !!active && preset?.version !== draft.expectedPresetVersion;
  const templates = form.templates.data?.templates;
  const noDate = draft.tasks.filter(({ anchorDate }) => !anchorDate).length;
  const gone = !!templates && draft.tasks.some(
    (task) => !templates.some(({ id, kind, archived }) => id === task.templateId && kind === "task" && !archived),
  );

  function problemsOf(step: number): Problem[] {
    if (step === 0)
      return [
        ...(nameError ? [{ note: "Name is missing", text: nameError }] : []),
        ...(emailError ? [{ note: address ? "Email is not complete" : "Email is missing", text: emailError }] : []),
      ];
    if (step === 1)
      return [
        ...(presetChanged ? [{ note: "The preset changed", text: "Look at the red box above first." }] : []),
        ...(capacityValid(draft.membership) ? [] : [{ note: "Hours are missing", text: hoursText }]),
      ];
    if (step === 2)
      return [
        ...(gone ? [{ note: "A task is not available", text: "Take it out first." }] : []),
        ...(noDate
          ? [{ note: noDate > 1 ? `${noDate} dates are missing` : "A date is missing", text: "Pick a day for each task." }]
          : []),
      ];
    if (!presented) return [];
    const open = presented.unresolved.length;
    return [
      ...(open
        ? [{ note: open > 1 ? `${open} problems are open` : "1 problem is open", text: presented.unresolved[0].message }]
        : []),
      ...(presented.accountMode === "new_account" && form.passwordProblem
        ? [{ note: "First password is missing", text: form.passwordProblem }]
        : []),
    ];
  }
  const problems = problemsOf(stage);

  function go(step: number) {
    setTried(false);
    setStage(step);
  }

  async function next() {
    const [first] = problems;
    if (first) {
      setTried(true);
      if (stage === 0) (nameError ? inputs.current.name : inputs.current.email)?.focus();
      if (stage === 3 && !presented?.unresolved.length) inputs.current.password?.focus();
      say({ kind: "missing", title: first.note, detail: first.text });
      return;
    }
    if (stage < 2) return go(stage + 1);
    // The check looks at everything again, also after a new access took the words away
    const step = [0, 1, 2].find((one) => problemsOf(one).length);
    if (step !== undefined) {
      setStage(step);
      setTried(true);
      return;
    }
    if (stage === 3 && presented) return add();
    if (!maySend()) return;
    tell(await form.inspect());
    setTried(false);
  }

  const busy = form.inspecting || form.applying;
  const check = stage === 3 && !presented;
  const people = lists.people.filter((person) => person.active);
  const asPick = (person: PeopleContext["people"][number]) => ({
    id: person.id,
    name: person.id === work.me.id ? `${person.name} (you)` : person.name,
    detail: person.employeeId || person.email,
  });
  const grantable = grantableRoles(work.me.role);

  return (
    <PageFrame
      {...PAGE}
      onBack={
        stage > 0 && stage < 4
          ? () => {
              if (busy) return;
              if (stage === 3) form.backToChoices();
              else go(stage - 1);
            }
          : undefined
      }
      testID="add-person"
      strip={
        <ActionStrip
          note={
            form.applying
              ? "Adding the person"
              : form.inspecting
                ? "Checking everything"
                : check
                  ? "The check is too old"
                  : (problems[0]?.note ?? (stage === 3 ? "Ready to add" : "Ready"))
          }
          noteIcon={icons.record}
        >
          <Button
            kind="primary"
            label={stage < 3 ? "Next" : check ? "Check again" : "Add person"}
            icon={stage < 3 ? icons.next : check ? icons.retry : icons.invite}
            iconAfter={stage < 3}
            busy={busy}
            busyLabel={form.applying ? "Adding…" : "Checking…"}
            testID="add-next"
            onPress={() => void next()}
          />
        </ActionStrip>
      }
    >
      <View style={styles.form}>
        <View accessibilityLiveRegion="polite" style={styles.step}>
          <Text style={styles.count}>{`Step ${Math.min(stage, 3) + 1} of 4`}</Text>
          <Text accessibilityRole="header" style={styles.title}>
            {STEPS[Math.min(stage, 3)]}
          </Text>
        </View>

        {stage === 0 ? (
          <>
            <Field
              ref={(view) => {
                inputs.current.name = view;
              }}
              label="Name"
              required
              autoComplete="off"
              autoCapitalize="words"
              maxLength={120}
              value={draft.name}
              onChangeText={(name) => setDraft({ ...draft, name })}
              error={tried ? nameError : undefined}
              testID="add-name"
            />
            <Field
              ref={(view) => {
                inputs.current.email = view;
              }}
              label="Email"
              required
              icon={icons.email}
              autoComplete="off"
              placeholder="name@company.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              value={draft.email}
              onChangeText={(email) => setDraft({ ...draft, email })}
              error={tried ? emailError : undefined}
              testID="add-email"
            />
          </>
        ) : null}

        {stage === 1 ? (
          <>
            {presets.error ? (
              <Notice
                kind="red"
                text="The presets could not be loaded. You can fill in the access yourself."
                action={{ label: "Try again", onPress: presets.retry }}
              />
            ) : null}
            {presetChanged ? (
              <Notice
                kind="red"
                text={preset ? "This preset was changed meanwhile." : "This preset is not available any more."}
                action={
                  preset
                    ? { label: "Use the new one", onPress: () => form.choosePreset(preset.id) }
                    : { label: "Go on without it", onPress: () => form.choosePreset("") }
                }
              />
            ) : null}
            {active?.length ? (
              <SelectField
                label="Preset"
                icon={icons.template}
                value={preset?.name ?? "No preset"}
                help="It fills in the access and the first tasks."
                onPress={() => {
                  // Its first tasks need the list of the templates
                  if (form.templates.data) setChoosing(true);
                  else {
                    if (form.templates.error) form.templates.retry();
                    say({ kind: "info", title: "One moment", detail: "The first tasks of the presets are loading." });
                  }
                }}
              />
            ) : active ? (
              <Notice text="No presets yet. Fill in the access yourself." />
            ) : null}
            <AccessFields
              value={draft.membership}
              onChange={(patch) => setDraft({ ...draft, membership: { ...draft.membership, ...patch } })}
              roles={lists.roles.filter((role) => grantable.includes(role))}
              departments={lists.departments}
              managers={people.map(asPick)}
            />
          </>
        ) : null}

        {stage === 2 ? (
          <StartTasksPart
            form={form}
            owners={people.map(asPick)}
            reviewers={people.filter(({ role }) => role !== "viewer").map(asPick)}
            tried={tried}
          />
        ) : null}

        {stage === 3 && presented ? (
          <CheckPart
            check={presented}
            context={lists}
            projects={form.projects.data?.projects ?? []}
            password={form.password}
            passwordError={tried && form.passwordProblem ? form.passwordProblem : undefined}
            passwordRef={(view) => {
              inputs.current.password = view;
            }}
            onPassword={form.setPassword}
          />
        ) : null}
        {check ? <Notice text="Something changed since the last check, or it took too long. Check again." /> : null}
        {stage === 3 && !busy ? (
          <TextButton label="Change something" icon={icons.edit} onPress={form.backToChoices} />
        ) : null}
      </View>

      <TaskChoiceSheet
        open={choosing}
        title="Preset"
        search="Find a preset"
        none="No preset"
        choices={(active ?? []).map(({ id, name, membership }) => ({
          id,
          label: name,
          detail: roleName(membership.role),
        }))}
        value={draft.presetId ? [draft.presetId] : []}
        onChange={([id = ""]) => form.choosePreset(id)}
        onClose={() => setChoosing(false)}
      />
      {question}
    </PageFrame>
  );
}

function refusalText(error: unknown): string {
  const { status, code, message } = (error ?? {}) as { status?: unknown; code?: unknown; message?: unknown };
  if (code === NO_NEW_ACCOUNTS) return "The server cannot make new accounts yet. Invite the person instead.";
  if (typeof status !== "number" || status === 0 || status >= 500) return "Check your internet, then try again.";
  if (status === 401 || status === 403 || status === 404) return "You cannot do this any more. Your access may have changed.";
  return (typeof message === "string" && message) || "Try again in a moment.";
}

const styles = StyleSheet.create({
  form: { padding: space.lg, paddingBottom: space.xxl, gap: space.fields },
  step: { gap: space.xxs },
  count: { ...text.note, color: color.sub },
  title: { ...text.section, color: color.ink },
});
