import { capacityValid, membershipForSubmission } from "./peopleCapacity";
import PeopleProjection from "./PeopleProjection";
import { businessAttemptGeneration } from "./businessAttempts";
import { onboardingTaskReview } from "../../shared/people/taskReview";
import {
  newPasswordProblem,
  passwordRequirement,
} from "../../shared/auth/password";
import PasswordInput from "./PasswordInput";
import DeadlinePicker from "./DeadlinePicker";
import { useEffect, useEffectEvent, useState } from "react";
import { Text, Box } from "./GluestackUI";
import { router } from "expo-router";
import { useWorkspace } from "./Workspace";
import Page from "./PeoplePage";
import { Action } from "./ConnectUI";
import { useRamInput } from "./ramInput";
import {
  usePeopleEditorBasis,
  usePeopleRead,
  usePeopleMutation,
  usePeopleResult,
  emptyOnboarding,
  onboardingStages,
  privateInviteCopy,
  type PeopleContext,
  type PeoplePreset,
  type OnboardingPreview,
  type PeopleResult,
} from "./people";
import {
  DiscardPeopleAttempt,
  PeopleField,
  PeopleChoice,
  PeopleMembershipFields,
  SessionEffect,
} from "./PeopleControls";
import type {
  TaskTemplateView,
  ExecutionProject,
} from "../../shared/business/types";
import { copy as copyStyle } from "./copy";
import {
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { colors, space } from "./mobileTheme";
import { notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
export default function PeopleOnboarding() {
  const w = useWorkspace();
  const context = usePeopleRead<PeopleContext>("/people/context");
  const presets = usePeopleRead<{ items: PeoplePreset[] }>("/people/presets");
  const templates = usePeopleRead<{ templates: TaskTemplateView[] }>(
    "/task-templates",
  );
  const projects = usePeopleRead<{ projects: ExecutionProject[] }>("/projects");
  const [draft, setDraft, retire] = useRamInput(
    "$people-onboard",
    "intent",
    emptyOnboarding,
  );
  const [stage, setStage] = useState(0);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{
    basis: string;
    value: OnboardingPreview;
  }>();
  const [done, setDone] = usePeopleResult<PeopleResult>();
  const previewAction = usePeopleMutation("$people-onboard-preview");
  const action = usePeopleMutation(
    "$people-onboard-apply",
    draft.tasks.flatMap((t) => [
      "/task-templates/" + t.templateId,
      ...(t.projectId ? ["/projects/" + t.projectId] : []),
    ]),
  );
  const basis = usePeopleEditorBasis(w.work?.readBasis);
  const ready = context.ready && w.foreground;
  const passwordProblem = newPasswordProblem(password);
  const identityReady = !!draft.name.trim() && draft.email.includes("@");
  const presented = preview?.basis === basis ? preview.value : undefined;
  const current = ready ? presented : undefined;
  const unknown = action.attempt?.state === "unknown";
  const problem = error || action.error || previewAction.error;
  const passwordScope =
    businessAttemptGeneration() +
    ":" +
    basis +
    ":" +
    w.company +
    ":" +
    w.session?.user.id;
  const [capturedPasswordScope, setCapturedPasswordScope] =
    useState(passwordScope);
  if (capturedPasswordScope !== passwordScope) {
    setCapturedPasswordScope(passwordScope);
    setPassword("");
    setPreview(undefined);
  }
  const sent = useUnsavedForm(
    stage < 4 &&
      (!!password ||
        JSON.stringify(draft) !== JSON.stringify(emptyOnboarding())),
  );
  // The preview and the password go with the access above
  const [wasRefused, setWasRefused] = useState(false);
  if (!!context.denied !== wasRefused) {
    setWasRefused(!!context.denied);
    if (context.denied) {
      setStage(0);
      setError("");
    }
  }
  const dropTyped = useEffectEvent(() => {
    retire();
  });
  useEffect(() => {
    if (context.denied) dropTyped();
  }, [context.denied]);
  async function inspect() {
    if (!ready || !identityReady) {
      if (ready) {
        setStage(0);
        setError(
          "Re-enter name and email, then review current access and starting work.",
        );
      }
      return;
    }
    if (!capacityValid(draft.membership)) return;
    previewAction.abandon();
    try {
      const value = await previewAction.execute<OnboardingPreview>(
        "/people/onboarding/preview",
        { ...draft, membership: membershipForSubmission(draft.membership) },
      );
      setPreview({ basis, value });
      setStage(3);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function apply() {
    const payload =
      action.attempt?.payload ??
      (current
        ? {
            previewId: current.id,
            expectedPreviewVersion: current.version,
            ...(current.accountMode === "new_account" ? { password } : {}),
          }
        : undefined);
    if (!payload) return;
    try {
      const pending = action.execute<PeopleResult>(
        "/people/onboarding/apply",
        payload,
        "POST",
        (value) => {
          setPassword("");
          retire(draft);
          sent();
          setDone(value);
          setStage(4);
        },
      );
      setPassword("");
      await pending;
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Page>
      <ScreenHeading title="Add person" />
      {stage < 4 && (
        <Surface>
          <Box
            accessibilityRole="progressbar"
            accessibilityValue={{
              min: 1,
              max: 4,
              now: stage + 1,
              text: onboardingStages[stage],
            }}
          >
            <Text style={mobileUI.filterLabel}>Step {stage + 1} of 4</Text>
            <Text style={mobileUI.sectionTitle}>{onboardingStages[stage]}</Text>
            <Box
              style={{
                flexDirection: "row",
                gap: space.xs,
                marginTop: space.sm,
              }}
            >
              {onboardingStages.slice(0, 4).map((label, index) => (
                <Box
                  key={label}
                  style={{
                    flex: 1,
                    height: 4,
                    borderRadius: 2,
                    backgroundColor:
                      index <= stage ? colors.accent : colors.border,
                  }}
                />
              ))}
            </Box>
          </Box>
        </Surface>
      )}
      {context.denied ? (
        <StatusNotice tone="error">{notAvailableText}</StatusNotice>
      ) : (
        !ready && <StatusNotice>Checking current company access…</StatusNotice>
      )}
      {!!problem && <StatusNotice tone="error">{problem}</StatusNotice>}
      {unknown ? (
        <Box style={copyStyle.stack}>
          <Text style={copyStyle.text}>
            Submitted request: its original preview, password, version and
            action key remain frozen while the result is unknown.
          </Text>
          <PeopleField
            label="Submitted preview version"
            value={String(action.attempt?.payload.expectedPreviewVersion ?? "")}
            onChange={() => {}}
            disabled
          />
          <Action
            title="Retry the same submission"
            disabled={!ready || action.busy}
            onPress={() => void apply()}
          />
          <DiscardPeopleAttempt
            disabled={action.busy}
            onDiscard={() => {
              action.abandon();
              setError("");
            }}
          />
        </Box>
      ) : stage === 4 ? (
        <Box style={copyStyle.stack}>
          {ready && done && (
            <>
              <StatusNotice tone="success">
                Company onboarding completed.
              </StatusNotice>
              <SessionEffect effect={done.sessionEffect} />
              <Action
                title="Open current People"
                onPress={() =>
                  router.replace({
                    pathname: "/people",
                    params: { company: w.company },
                  })
                }
              />
            </>
          )}
        </Box>
      ) : (
        <>
          <Box style={stage === 0 ? copyStyle.stack : { display: "none" }}>
            <PeopleField
              label="Name"
              value={draft.name}
              onChange={(name) => setDraft({ ...draft, name })}
            />
            <PeopleField
              label="Email"
              email
              value={draft.email}
              onChange={(email) => setDraft({ ...draft, email })}
            />
            <Action
              title="Continue to access"
              primary
              disabled={
                !ready || !draft.name.trim() || !draft.email.includes("@")
              }
              onPress={() => setStage(1)}
            />
          </Box>
          <Box style={stage === 1 ? copyStyle.stack : { display: "none" }}>
            <PeopleChoice
              label="Onboarding preset"
              value={draft.presetId ?? ""}
              options={
                presets.ready
                  ? [
                      { id: "", name: "Manual access choices" },
                      ...presets.data!.items.filter((p) => !p.archived),
                    ]
                  : []
              }
              disabled={!ready}
              onChange={(id) => {
                const p = presets.data?.items.find((p) => p.id === id);
                setDraft({
                  ...draft,
                  presetId: p?.id,
                  expectedPresetVersion: p?.version,
                  membership: p?.membership ?? draft.membership,
                  tasks: p
                    ? p.templateIds.map((templateId) => ({
                        templateId,
                        expectedTemplateVersion:
                          templates.data?.templates.find(
                            (t) => t.id === templateId,
                          )?.version ?? 0,
                        anchorDate: "",
                        fields: {},
                      }))
                    : draft.tasks,
                });
              }}
            />
            <PeopleMembershipFields
              value={draft.membership}
              onChange={(membership) => setDraft({ ...draft, membership })}
              context={context.data}
              disabled={!ready}
            />
            <Text style={copyStyle.text}>{privateInviteCopy}</Text>
            <Action title="Edit person" onPress={() => setStage(0)} />
            <Action
              title="Continue to starting work"
              primary
              disabled={!ready || !capacityValid(draft.membership)}
              onPress={() => setStage(2)}
            />
          </Box>
          <Box style={stage === 2 ? copyStyle.stack : { display: "none" }}>
            <SectionHeading title="Optional starting task templates" />
            {templates.ready &&
              templates.data?.templates
                .filter((t) => t.kind === "task" && !t.archived)
                .map((t) => (
                  <Action
                    key={t.id}
                    title={t.name}
                    selected={draft.tasks.some((x) => x.templateId === t.id)}
                    onPress={() =>
                      setDraft({
                        ...draft,
                        tasks: draft.tasks.some((x) => x.templateId === t.id)
                          ? draft.tasks.filter((x) => x.templateId !== t.id)
                          : [
                              ...draft.tasks,
                              {
                                templateId: t.id,
                                expectedTemplateVersion: t.version,
                                anchorDate: "",
                                fields: {},
                              },
                            ],
                      })
                    }
                  />
                ))}
            {draft.tasks.map((task, index) => {
              const update = (patch: Partial<typeof task>) =>
                setDraft({
                  ...draft,
                  tasks: draft.tasks.map((x, i) =>
                    i === index ? { ...x, ...patch } : x,
                  ),
                });
              return (
                <Box key={task.templateId}>
                  <Text style={copyStyle.text}>
                    {templates.ready
                      ? (templates.data?.templates.find(
                          (t) => t.id === task.templateId,
                        )?.name ?? "Choose a current replacement")
                      : "Checking template access…"}
                  </Text>
                  <DeadlinePicker
                    label={"Template anchor " + (index + 1)}
                    dateLabel={"Anchor date " + (index + 1)}
                    date={task.anchorDate}
                    time=""
                    timezone={w.work?.company.timezone ?? "UTC"}
                    calendarOnly
                    disabled={!ready}
                    onChange={({ date }) => update({ anchorDate: date })}
                  />
                  <PeopleChoice
                    label={"Project " + (index + 1)}
                    value={task.projectId ?? ""}
                    options={
                      projects.ready
                        ? [
                            { id: "", name: "No project" },
                            ...projects.data!.projects,
                          ]
                        : []
                    }
                    disabled={!ready}
                    onChange={(id) => {
                      const p = projects.data?.projects.find(
                        (p) => p.id === id,
                      );
                      update({
                        projectId: p?.id,
                        expectedProjectVersion: p?.version,
                      });
                    }}
                  />
                  {(["ownerId", "reviewerId"] as const).map((field) => (
                    <PeopleChoice
                      key={field}
                      label={
                        (field === "ownerId"
                          ? "Owner "
                          : "Independent reviewer ") +
                        (index + 1)
                      }
                      value={String(task.fields[field] ?? "")}
                      options={
                        context.data
                          ? [
                              { id: "", name: "Use reviewed template default" },
                              ...context.data.people.filter(
                                (p) =>
                                  p.active &&
                                  (field !== "reviewerId" ||
                                    p.role !== "viewer"),
                              ),
                            ]
                          : []
                      }
                      disabled={!ready}
                      onChange={(uid) =>
                        update({ fields: { ...task.fields, [field]: uid } })
                      }
                    />
                  ))}
                </Box>
              );
            })}
            <Action title="Edit access" onPress={() => setStage(1)} />
            <Action
              title="Review onboarding"
              primary
              busy={previewAction.busy}
              disabled={
                !ready ||
                !capacityValid(draft.membership) ||
                previewAction.busy ||
                draft.tasks.some(
                  (t) => !t.anchorDate || t.expectedTemplateVersion < 1,
                )
              }
              onPress={() => void inspect()}
            />
          </Box>
          <Box style={stage === 3 ? copyStyle.stack : { display: "none" }}>
            {presented ? (
              <>
                <PeopleProjection current={!!current}>
                  <Text style={copyStyle.text}>
                    {presented.person.name} · {presented.person.email}
                  </Text>
                  {presented.grants.map((g) => (
                    <Text key={g.area}>{g.summary}</Text>
                  ))}
                  {presented.taskPreviews.map((t, i) => (
                    <Box key={i}>
                      <Text style={copyStyle.text}>
                        {String(t.fields.title ?? "Starting task")} · template
                        version {t.templateVersion}
                      </Text>
                      {onboardingTaskReview(
                        t,
                        context.data,
                        projects.data?.projects,
                      ).map((line, j) => (
                        <Text key={j}>{line}</Text>
                      ))}
                    </Box>
                  ))}
                  {presented.unresolved.map((u, i) => (
                    <Text key={i}>{u.message}</Text>
                  ))}
                  <SessionEffect effect={presented.sessionEffect} />
                </PeopleProjection>
                {presented.accountMode === "new_account" ? (
                  <Box style={copyStyle.stack}>
                    <Text style={copyStyle.text}>New account password</Text>
                    <PasswordInput
                      accessibilityLabel="New account password"
                      autoComplete="new-password"
                      value={password}
                      onChangeText={setPassword}
                    />
                    <Text style={copyStyle.text}>
                      {passwordProblem || passwordRequirement}
                    </Text>
                  </Box>
                ) : (
                  <Text style={copyStyle.text}>
                    The existing account name, password and account settings are
                    preserved.
                  </Text>
                )}
                <Action
                  title="Confirm onboarding"
                  primary
                  disabled={
                    !ready ||
                    action.busy ||
                    presented.unresolved.length > 0 ||
                    (presented.accountMode === "new_account" &&
                      !!passwordProblem)
                  }
                  onPress={() => void apply()}
                />
              </>
            ) : (
              <Text style={copyStyle.text}>
                Review your choices again to capture current source versions.
              </Text>
            )}
            <Action
              title="Edit reviewed choices"
              disabled={action.busy}
              onPress={() => {
                setStage(identityReady ? 2 : 0);
                setPassword("");
                setPreview(undefined);
              }}
            />
            {!identityReady && (
              <Text style={copyStyle.text}>
                Re-enter name and email, then review current access and starting
                work.
              </Text>
            )}
            <Action
              title="Create fresh preview"
              disabled={!ready || !identityReady || previewAction.busy}
              onPress={() => void inspect()}
            />
          </Box>
        </>
      )}
    </Page>
  );
}
