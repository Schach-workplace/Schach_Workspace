// The logic is in features/people/review/useAccessReview.ts, for this view and for the new page.
import PeopleProjection from "./PeopleProjection";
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
import { formatWorkDate } from "./workDates";
import { directRevocationCopy, type ReviewDecision } from "./people";
import {
  DiscardPeopleAttempt,
  PeopleField,
  PeopleChoice,
  PeopleMembershipFields,
  SessionEffect,
} from "./PeopleControls";
import { copy as copyStyle } from "./copy";
import { notAvailableText } from "./features/shell/accessRule";
import { fieldsOf, useAccessReview } from "./features/people/review/useAccessReview";
export default function AccessReview() {
  const w = useWorkspace();
  const {
    context,
    ready,
    history,
    draft,
    setReason,
    capture,
    update,
    search,
    setSearch,
    visibleIDs,
    checkable,
    preview,
    checking,
    current,
    confirmed,
    setConfirmed,
    complete,
    finishing,
    unknown,
    abandon,
    done,
    startAgain,
    error: decisionError,
  } = useAccessReview();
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
            disabled={!ready || finishing}
            onPress={() => void complete()}
          />
          <DiscardPeopleAttempt disabled={finishing} onDiscard={abandon} />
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
              <Action title="Start another review" onPress={startAgain} />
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
              onPress={() => capture()}
            />
            <PeopleField
              label="Review reason"
              value={draft.reason}
              onChange={setReason}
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
                      fields: action === "change" && p ? fieldsOf(p) : undefined,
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
            disabled={!checkable || checking}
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
                  finishing ||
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
