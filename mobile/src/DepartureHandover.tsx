// The logic is in features/people/leave (useDeparture.ts, useStopAccess.ts), for this view and for the new page.
import PeopleProjection from "./PeopleProjection";
import { useState } from "react";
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
import {
  usePeopleRead,
  departureStages,
  replacementLabel,
  directRevocationCopy,
  type PeopleContext,
  type DepartureReplacement,
} from "./people";
import {
  DiscardPeopleAttempt,
  PeopleField,
  PeopleChoice,
  SessionEffect,
} from "./PeopleControls";
import { copy as copyStyle } from "./copy";
import GlobalAccountOffboarding from "./GlobalAccountOffboarding";
import { notAvailableText } from "./features/shell/accessRule";
import { useDeparture } from "./features/people/leave/useDeparture";
import { useStopAccess } from "./features/people/leave/useStopAccess";
export function DirectCompanyRevocation({ userId }: { userId: string }) {
  const w = useWorkspace();
  const context = usePeopleRead<PeopleContext>("/people/context");
  const [confirmed, setConfirmed] = useState(false);
  const person = context.data?.people.find((p) => p.id === userId);
  const { busy, failure, done, stop } = useStopAccess(person);
  const error = failure ? (failure as Error).message : "";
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
        onPress={() => void stop(() => setConfirmed(false))}
      />
    </Surface>
  );
}
export default function DepartureHandover({ userId }: { userId: string }) {
  const w = useWorkspace();
  const {
    context,
    ready,
    draft,
    setReason,
    presented,
    stage,
    setStage,
    choiceOf,
    choose,
    chooseRoute,
    preview,
    checking,
    confirmed,
    setConfirmed,
    apply,
    finishing,
    unknown,
    abandon,
    done,
    error: departureError,
  } = useDeparture(userId);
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
            disabled={!ready || finishing}
            onPress={() => void apply()}
          />
          <DiscardPeopleAttempt disabled={finishing} onDiscard={abandon} />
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
              onChange={setReason}
            />
            <Action
              title="Inspect current obligations"
              primary={!presented}
              disabled={!ready || !draft.reason.trim() || checking}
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
                    value={choiceOf(item)?.newUserId ?? "__choose"}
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
                    onChange={(newUserId) => choose(item, newUserId)}
                  />
                  {item.kind === "expense_review_route" && (
                    <PeopleChoice
                      disabled={!ready}
                      label="Review routing"
                      value={choiceOf(item)?.action ?? "transfer"}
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
                      onChange={(action) =>
                        chooseRoute(
                          item,
                          action as DepartureReplacement["action"],
                        )
                      }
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
                disabled={!ready || checking}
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
                    disabled={!ready || !confirmed || finishing}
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
