import { capacityValid, membershipForSubmission } from "./peopleCapacity";
import PeopleProjection from "./PeopleProjection";
import { useEffect, useEffectEvent, useState } from "react";
import { Text, Box } from "./GluestackUI";
import { useWorkspace } from "./Workspace";
import Page from "./PeoplePage";
import { Action } from "./ConnectUI";
import {
  EmptyState,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { useRamInput } from "./ramInput";
import { formatWorkDate } from "./workDates";
import {
  usePeopleEditorBasis,
  usePeopleRowIDs,
  usePeopleRead,
  usePeopleMutation,
  usePeopleResult,
  initialDecisions,
  directRevocationCopy,
  type PeopleContext,
  type AccessReviewView,
  type ReviewDecision,
} from "./people";
import {
  DiscardPeopleAttempt,
  PeopleField,
  PeopleChoice,
  PeopleMembershipFields,
  SessionEffect,
} from "./PeopleControls";
import { copy as copyStyle } from "./copy";
import { notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
export default function AccessReview() {
  const w = useWorkspace();
  const context = usePeopleRead<PeopleContext>("/people/context");
  const history = usePeopleRead<{ items: AccessReviewView[] }>(
    "/people/access-reviews",
  );
  const [draft, setDraft, retire] = useRamInput(
    "$people-review",
    "draft",
    () => ({ reason: "", decisions: [] as ReviewDecision[] }),
  );
  const [search, setSearch] = useState("");
  const [review, setReview] = usePeopleResult<{
    basis: string;
    value: AccessReviewView;
  }>();
  const [done, setDone] = usePeopleResult<AccessReviewView>();
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const previewAction = usePeopleMutation("$people-review-preview");
  const action = usePeopleMutation("$people-review-complete");
  const basis = usePeopleEditorBasis(w.work?.readBasis);
  const ready = context.ready && w.foreground;
  const current = ready && review?.basis === basis ? review.value : undefined;
  const visibleIDs = usePeopleRowIDs(
    context.data?.people
      .filter((p) =>
        `${p.name} ${p.email}`.toLowerCase().includes(search.toLowerCase()),
      )
      .map((p) => p.id),
    basis,
  );
  const sent = useUnsavedForm(
    !!draft.reason || draft.decisions.some((d) => d.action !== "keep"),
  );
  // The decisions hold copied roles and hours. The previewed review goes by itself (usePeopleResult).
  const [wasRefused, setWasRefused] = useState(false);
  if (!!context.denied !== wasRefused) {
    setWasRefused(!!context.denied);
    if (context.denied) {
      setSearch("");
      setConfirmed(false);
      setError("");
    }
  }
  const dropDraft = useEffectEvent(() => {
    retire();
  });
  useEffect(() => {
    if (context.denied) dropDraft();
  }, [context.denied]);
  const unknown = action.attempt?.state === "unknown";
  const decisionError = error || action.error || previewAction.error;
  function update(uid: string, change: Partial<ReviewDecision>) {
    setReview(undefined);
    setDraft({
      ...draft,
      decisions: draft.decisions.map((d) =>
        d.userId === uid ? { ...d, ...change } : d,
      ),
    });
  }
  const capacitiesValid = draft.decisions.every(
    (d) => d.action !== "change" || capacityValid(d.fields ?? {}),
  );
  async function preview() {
    if (!capacitiesValid) return;
    previewAction.abandon();
    try {
      const value = await previewAction.execute<AccessReviewView>(
        "/people/access-reviews/preview",
        {
          ...draft,
          decisions: draft.decisions.map((d) =>
            d.fields ? { ...d, fields: membershipForSubmission(d.fields) } : d,
          ),
        },
      );
      setReview({ basis, value });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function complete() {
    const payload =
      action.attempt?.payload ??
      (current
        ? {
            previewId: current.previewId,
            expectedReviewVersion: current.version,
          }
        : undefined);
    const path =
      action.attempt?.target?.path ??
      (current ? "/people/access-reviews/" + current.id + "/complete" : "");
    if (!payload || !path) return;
    try {
      await action.execute<AccessReviewView>(path, payload, "POST", (value) => {
        retire(draft);
        sent();
        setDone(value);
      });
      history.retry();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Page>
      <ScreenHeading
        title="Review company access"
        description="Capture current memberships, review decisions, and confirm the attestation."
      />
      {!!decisionError && (
        <StatusNotice tone="error">{decisionError}</StatusNotice>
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
            Checking current company authority…
          </Text>
        )}
      </Box>
      {unknown ? (
        <>
          <StatusNotice>
            The captured completion may already have succeeded.
          </StatusNotice>
          <Action
            title="Retry the same submission"
            disabled={!ready || action.busy}
            onPress={() => void complete()}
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
                Access attestation completed. Handover is recorded separately.
              </StatusNotice>
              {done.decisions.map((d) => (
                <Text key={d.userId} style={copyStyle.text}>
                  {context.data?.people.find((p) => p.id === d.userId)?.name ??
                    "Company member"}
                  {` · ${d.accessOutcome?.replaceAll("_", " ") ?? "Access reviewed"} · handover ${d.handoverStatus?.replaceAll("_", " ") ?? "not recorded"}`}
                </Text>
              ))}
              <SessionEffect effect={done.sessionEffect} />
              <Action
                title="Start another review"
                onPress={() => {
                  setDone(undefined);
                  setReview(undefined);
                }}
              />
            </>
          )}
        </>
      ) : (
        <>
          <Surface>
            <SectionHeading title="Capture memberships" />
            <Action
              title="Capture current company memberships"
              disabled={!ready}
              onPress={() => {
                setReview(undefined);
                setDraft({
                  reason: draft.reason,
                  decisions: initialDecisions(context.data!.people),
                });
              }}
            />
            <PeopleField
              label="Review reason"
              value={draft.reason}
              onChange={(reason) => {
                setReview(undefined);
                setDraft({ ...draft, reason });
              }}
              multiline
            />
          </Surface>
          <SectionHeading title="Membership decisions" />
          <PeopleField
            label="Filter reviewed members"
            value={search}
            onChange={setSearch}
          />
          {draft.decisions.map((d) => {
            const p = context.data?.people.find((p) => p.id === d.userId);
            if (!visibleIDs.includes(d.userId)) return null;
            return (
              <Surface key={d.userId}>
                <PeopleProjection current={ready}>
                  <SectionHeading
                    title={p?.name ?? "Company member"}
                    description={p?.role}
                  />
                </PeopleProjection>
                <PeopleChoice
                  disabled={!ready}
                  label="Access decision"
                  value={d.action}
                  options={[
                    { id: "keep", name: "Keep access" },
                    { id: "change", name: "Change reviewed access" },
                    {
                      id: "departure_required",
                      name: "Departure follow-up required",
                    },
                    { id: "revoke_access", name: "Revoke company access" },
                  ]}
                  onChange={(action) =>
                    update(d.userId, {
                      action: action as ReviewDecision["action"],
                      fields:
                        action === "change" && p
                          ? {
                              role: p.role,
                              departmentId: p.departmentId,
                              managerId: p.managerId,
                              title: p.title,
                              capacityHours: p.capacityHours,
                            }
                          : undefined,
                    })
                  }
                />
                {d.action === "change" && (
                  <PeopleMembershipFields
                    context={context.data}
                    disabled={!ready}
                    value={{
                      role: "member",
                      departmentId: "",
                      managerId: "",
                      title: "",
                      capacityHours: 40,
                      ...d.fields,
                    }}
                    onChange={(fields) => update(d.userId, { fields })}
                  />
                )}
              </Surface>
            );
          })}
          <Text style={copyStyle.text}>
            Filtered members remain in the complete captured review.
          </Text>
          {draft.decisions.some((d) => d.action === "revoke_access") && (
            <Surface>
              <SectionHeading
                title="Confirm access revocation"
                description={directRevocationCopy}
              />
              <Action
                title="I confirm the explicit company access revocations"
                selected={confirmed}
                onPress={() => setConfirmed(!confirmed)}
              />
            </Surface>
          )}
          <Action
            title="Preview access decisions"
            primary={!current}
            disabled={
              !ready ||
              previewAction.busy ||
              !draft.reason.trim() ||
              draft.decisions.length === 0 ||
              !capacitiesValid
            }
            onPress={() => void preview()}
          />
          {current && (
            <Surface>
              <SectionHeading title="Reviewed decisions" />
              <Text style={copyStyle.text}>
                Captured review version {current.version}. Pending departures do
                not certify a completed handover.
              </Text>
              <SessionEffect effect={current.sessionEffect} />
              <Action
                title="Complete access attestation"
                primary
                disabled={
                  !ready ||
                  action.busy ||
                  (draft.decisions.some((d) => d.action === "revoke_access") &&
                    !confirmed)
                }
                onPress={() => void complete()}
              />
            </Surface>
          )}
        </>
      )}
      {history.ready && (
        <>
          <SectionHeading title="Review history" />
          {!history.data?.items.length ? (
            <EmptyState
              title="No reviews recorded."
              description="Completed and previous reviews will appear here."
            />
          ) : (
            history.data.items.map((r) => (
              <Surface key={r.id}>
                <Text style={mobileUI.recordTitle}>{r.reason}</Text>
                <Text style={mobileUI.secondary}>
                  {r.state} ·{" "}
                  {formatWorkDate(
                    r.completedAt || r.createdAt,
                    w.work?.company.timezone,
                  )}
                </Text>
              </Surface>
            ))
          )}
        </>
      )}
      {!!history.error && !history.denied && (
        <StatusNotice
          tone="error"
          action={
            <Action title="Retry review history" onPress={history.retry} />
          }
        >
          {history.error}
        </StatusNotice>
      )}
    </Page>
  );
}
