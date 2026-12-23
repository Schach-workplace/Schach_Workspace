import PeopleProjection from "./PeopleProjection";
import { businessAttemptGeneration } from "./businessAttempts";
import { useEffect, useEffectEvent, useState } from "react";
import { Text, Box } from "./GluestackUI";
import { router } from "expo-router";
import { useWorkspace } from "./Workspace";
import Page from "./PeoplePage";
import { Action } from "./ConnectUI";
import {
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { useRamInput } from "./ramInput";
import { client } from "./client";
import {
  usePeopleEditorBasis,
  usePeopleRead,
  usePeopleMutation,
  usePeopleResult,
  departureStages,
  replacementLabel,
  directRevocationCopy,
  type PeopleContext,
  type DeparturePreview,
  type DepartureReplacement,
  type PeopleResult,
} from "./people";
import {
  DiscardPeopleAttempt,
  PeopleField,
  PeopleChoice,
  SessionEffect,
} from "./PeopleControls";
import { copy as copyStyle } from "./copy";
import GlobalAccountOffboarding from "./GlobalAccountOffboarding";
import { isRefused, notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
export function DirectCompanyRevocation({ userId }: { userId: string }) {
  const w = useWorkspace();
  const context = usePeopleRead<PeopleContext>("/people/context");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = usePeopleResult<boolean>();
  const person = context.data?.people.find((p) => p.id === userId);
  async function revoke() {
    if (!person) return;
    setBusy(true);
    const generation = client.generation;
    const hardGeneration = businessAttemptGeneration();
    try {
      await client.request(
        "/companies/" + w.company + "/people/" + userId,
        "PATCH",
        { active: false, expectedVersion: person.membershipVersion },
      );
      if (
        generation === client.generation &&
        hardGeneration === businessAttemptGeneration()
      ) {
        setDone(true);
        setConfirmed(false);
        await w.refresh();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Surface>
      <SectionHeading
        title="Revoke company access"
        description={directRevocationCopy}
      />
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      {done && (
        <StatusNotice tone="success">
          Company access revoked. Handover was not performed.
        </StatusNotice>
      )}
      <Action
        title="I confirm revocation with responsibilities retained"
        selected={confirmed}
        disabled={!context.ready || busy}
        onPress={() => setConfirmed(!confirmed)}
      />
      <Action
        title="Revoke company access"
        disabled={
          !context.ready ||
          !person?.active ||
          person.id === w.work?.me.id ||
          !confirmed ||
          busy
        }
        onPress={() => void revoke()}
      />
    </Surface>
  );
}
export default function DepartureHandover({ userId }: { userId: string }) {
  const w = useWorkspace();
  const context = usePeopleRead<PeopleContext>("/people/context");
  const [draft, setDraft, retire] = useRamInput(
    "$people-departure:" + userId,
    "draft",
    () => ({ reason: "", replacements: [] as DepartureReplacement[] }),
  );
  const [view, setView] = usePeopleResult<{
    basis: string;
    value: DeparturePreview;
  }>();
  const [confirmed, setConfirmed] = useState(false);
  const [stage, setStage] = useState(0);
  const [done, setDone] = usePeopleResult<PeopleResult>();
  const [error, setError] = useState("");
  const action = usePeopleMutation(
    "$people-departure-apply:" + userId,
    (view?.value.liveItems ?? []).flatMap((i) =>
      i.kind.startsWith("task_")
        ? ["/tasks/" + i.sourceId]
        : i.kind.startsWith("milestone_")
          ? ["/project-milestones/" + i.sourceId]
          : i.kind === "project_owner"
            ? ["/projects/" + i.sourceId]
            : i.kind === "goal_owner"
              ? ["/goals/" + i.sourceId]
              : [],
    ),
  );
  const previewAction = usePeopleMutation(
    "$people-departure-preview:" + userId,
  );
  const basis = usePeopleEditorBasis(w.work?.readBasis);
  const ready = context.ready && w.foreground;
  const presented = view?.basis === basis ? view.value : undefined;
  const current = ready ? presented : undefined;
  const unknown = action.attempt?.state === "unknown";
  const departureError = error || action.error || previewAction.error;
  const sent = useUnsavedForm(!!draft.reason || draft.replacements.length > 0);
  // The inspected responsibilities go by themselves (usePeopleResult)
  const [wasRefused, setWasRefused] = useState(false);
  if (!!context.denied !== wasRefused) {
    setWasRefused(!!context.denied);
    if (context.denied) {
      setConfirmed(false);
      setStage(0);
      setError("");
    }
  }
  const dropDraft = useEffectEvent(() => {
    retire();
  });
  useEffect(() => {
    if (context.denied) dropDraft();
  }, [context.denied]);
  async function preview(empty = false) {
    setError("");
    previewAction.abandon();
    try {
      const value = await previewAction.execute<DeparturePreview>(
        "/people/" + userId + "/departure/preview",
        { reason: draft.reason, replacements: empty ? [] : draft.replacements },
      );
      setView({ basis, value });
      setStage(value.readyToApply ? 2 : 1);
    } catch (e) {
      if (isRefused(e)) {
        setView(undefined);
        setConfirmed(false);
        setStage(0);
      }
      setError(isRefused(e) ? notAvailableText : (e as Error).message);
    }
  }
  async function apply() {
    const payload =
      action.attempt?.payload ??
      (current
        ? {
            previewId: current.id,
            expectedPreviewVersion: current.version,
            confirmCompanyDeparture: true,
          }
        : undefined);
    if (!payload) return;
    try {
      await action.execute<PeopleResult>(
        "/people/" + userId + "/departure/apply",
        payload,
        "POST",
        (r) => {
          retire(draft);
          sent();
          setDone(r);
        },
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Page>
      <ScreenHeading
        title="Review company departure"
        description="Inspect current responsibilities and review the handover before confirming departure."
        eyebrow={
          done || unknown
            ? undefined
            : `Step ${stage + 1} of ${departureStages.length} · ${departureStages[stage]}`
        }
      />
      {!!departureError && (
        <StatusNotice tone="error">{departureError}</StatusNotice>
      )}
      <Box
        accessibilityElementsHidden={ready}
        importantForAccessibility={ready ? "no-hide-descendants" : "auto"}
        style={ready ? { display: "none" } : undefined}
      >
        {context.error ? (
          <StatusNotice
            tone="error"
            action={
              context.denied ? undefined : (
                <Action title="Retry company access" onPress={context.retry} />
              )
            }
          >
            {context.denied ? notAvailableText : context.error}
          </StatusNotice>
        ) : (
          <Text style={mobileUI.secondary} accessibilityRole="progressbar">
            Checking current company access…
          </Text>
        )}
      </Box>
      {unknown ? (
        <>
          <StatusNotice>
            The original reviewed departure may already have completed.
          </StatusNotice>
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
        </>
      ) : done ? (
        <>
          {ready && (
            <>
              <StatusNotice tone="success">
                Reviewed company departure completed.
              </StatusNotice>
              <SessionEffect effect={done.sessionEffect} />
            </>
          )}
        </>
      ) : (
        <>
          <Surface>
            <SectionHeading title="Departure details" />
            <PeopleField
              label="Departure reason"
              value={draft.reason}
              multiline
              onChange={(reason) => {
                setView(undefined);
                setDraft({ ...draft, reason });
              }}
            />
            <Action
              title="Inspect current obligations"
              primary={!presented}
              disabled={!ready || !draft.reason.trim() || previewAction.busy}
              onPress={() => void preview(true)}
            />
          </Surface>
          {presented && (
            <>
              <SectionHeading
                title="Live responsibilities"
                description="Choose an eligible replacement for each open responsibility."
              />
              {presented.liveItems.map((item) => (
                <Surface key={item.kind + item.sourceId}>
                  <PeopleProjection current={ready}>
                    <SectionHeading
                      title={item.title}
                      description={[
                        replacementLabel(item.kind),
                        item.state?.replaceAll("_", " "),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    />
                  </PeopleProjection>
                  <PeopleChoice
                    disabled={!ready}
                    label={"Replacement for " + replacementLabel(item.kind)}
                    value={
                      draft.replacements.find(
                        (r) =>
                          r.kind === item.kind && r.sourceId === item.sourceId,
                      )?.newUserId ?? "__choose"
                    }
                    options={
                      !ready
                        ? []
                        : [
                            ...(item.allowsNoManager
                              ? [
                                  {
                                    id: "",
                                    name: "No manager — explicit reviewed choice",
                                  },
                                ]
                              : []),
                            ...item.candidates,
                          ]
                    }
                    onChange={(newUserId) => {
                      const replacement: DepartureReplacement = {
                        kind: item.kind,
                        sourceId: item.sourceId,
                        expectedVersion: item.version,
                        action: newUserId
                          ? "transfer"
                          : "clear_reporting_manager",
                        newUserId,
                      };
                      setDraft({
                        ...draft,
                        replacements: [
                          ...draft.replacements.filter(
                            (r) =>
                              r.kind !== item.kind ||
                              r.sourceId !== item.sourceId,
                          ),
                          replacement,
                        ],
                      });
                      setStage(1);
                    }}
                  />
                  {item.kind === "expense_review_route" && (
                    <PeopleChoice
                      disabled={!ready}
                      label="Review routing"
                      value={
                        draft.replacements.find(
                          (r) =>
                            r.kind === item.kind &&
                            r.sourceId === item.sourceId,
                        )?.action ?? "transfer"
                      }
                      options={[
                        {
                          id: "transfer",
                          name: "Route to selected eligible reviewer",
                        },
                        {
                          id: "retain_current_reviewer",
                          name: "Retain selected existing current reviewer",
                        },
                      ]}
                      onChange={(action) => {
                        setDraft({
                          ...draft,
                          replacements: draft.replacements.map((r) =>
                            r.kind === item.kind && r.sourceId === item.sourceId
                              ? {
                                  ...r,
                                  action:
                                    action as DepartureReplacement["action"],
                                }
                              : r,
                          ),
                        });
                        setStage(1);
                      }}
                    />
                  )}
                </Surface>
              ))}
              <PeopleProjection current={ready}>
                <Surface>
                  <SectionHeading title="Retained accepted history" />
                  <Text style={copyStyle.text}>
                    {presented.retainedHistory.tasks ?? 0} accepted or cancelled
                    tasks retain historical ownership and reviewers.
                  </Text>
                  <Text style={copyStyle.text}>
                    {presented.retainedHistory.milestones ?? 0} accepted
                    milestones and {presented.retainedHistory.projects ?? 0}{" "}
                    completed or archived projects remain unchanged.
                  </Text>
                  {presented.unresolved.map((u, i) => (
                    <StatusNotice
                      key={i}
                      tone="error"
                      action={
                        u.projectId ? (
                          <Action
                            title="Open project for authorized request changes"
                            onPress={() =>
                              router.push({
                                pathname: "/project/[id]",
                                params: {
                                  id: u.projectId!,
                                  company: w.company,
                                },
                              })
                            }
                          />
                        ) : undefined
                      }
                    >
                      {u.message}
                    </StatusNotice>
                  ))}
                  <SessionEffect effect={presented.sessionEffect} />
                </Surface>
              </PeopleProjection>
              <Action
                title="Review selected replacements"
                disabled={!ready || previewAction.busy}
                onPress={() => void preview()}
              />
              {presented.readyToApply && stage >= 2 && (
                <Surface>
                  <SectionHeading
                    title="Confirm reviewed departure"
                    description="Leave this company after transferring the reviewed responsibilities. Existing account sessions will end. Other company memberships remain."
                  />
                  <Action
                    title="I confirm the reviewed company departure"
                    selected={confirmed}
                    onPress={() => {
                      setConfirmed(!confirmed);
                      setStage(3);
                    }}
                  />
                  <Action
                    title="Complete company departure"
                    primary
                    disabled={!ready || !confirmed || action.busy}
                    onPress={() => void apply()}
                  />
                </Surface>
              )}
            </>
          )}
        </>
      )}
      <DirectCompanyRevocation userId={userId} />
      <GlobalAccountOffboarding key={userId} userId={userId} />
    </Page>
  );
}
