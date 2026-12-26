// No drawing: follows NewTask
// M11-T17.2 to .4: a person leaves: the reason, who takes over the open work, the summary, and the end of the access.
// Below: stop the access at once, and for the platform admin the end of the whole account.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { PeoplePerson } from "../../../people";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { color, space, text } from "../../../ui/theme";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { notAvailableText } from "../../shell/accessRule";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { mayEndAccess, refusalText } from "../access/accessRules";
import { CloseAccountPart } from "./CloseAccountPart";
import { HandoverCard } from "./HandoverCard";
import { blockersOf, blockerWords, historyWords } from "./leaveWords";
import { useDeparture } from "./useDeparture";
import { useStopAccess } from "./useStopAccess";

const PAGE = "/people/departure/[id]";
const TITLE = "Person leaves";
const OFFLINE = "This form needs internet";
const REASON_MOST = 4000;

export type DepartureScreenProps = { id: string };

type Known = { person: PeoplePerson; self: boolean; ends: boolean; admin: boolean };

export function DepartureScreen({ id }: DepartureScreenProps) {
  const { company, work, session } = useWorkspace();
  const [known, setKnown] = useState<Known | null>(null);
  const [readFrom, setReadFrom] = useState<typeof work>(null);
  // While the access is checked again the form stays, with everything that was chosen
  if (work && work !== readFrom) {
    setReadFrom(work);
    const person = work.people.find((one) => one.id === id);
    setKnown(
      person
        ? {
            person,
            self: person.id === work.me.id,
            ends: mayEndAccess(work.me, person),
            admin: !!session?.user.isPlatformAdmin && person.id !== work.me.id,
          }
        : null,
    );
  }
  const mayGoOn = useMayGoOn();

  if (known?.ends && known.person.active) return <DepartureForm person={known.person} />;
  const closes = !!known?.admin && (
    <View style={styles.form}>
      <CloseAccountPart
        userId={id}
        name={known.person.name}
        mayGoOn={mayGoOn}
        onClosed={() => backToPerson(id, company)}
      />
    </View>
  );
  return (
    <PageFrame page={PAGE} id={id} title={TITLE} subtitle={known?.person.name} offlineTitle={OFFLINE}>
      {!known ? (
        work ? (
          <ScreenState
            icon={icons.lock}
            title="You cannot see this person"
            detail="The person is not in your company, or you have no access."
          />
        ) : (
          <Loading label="Loading the person" />
        )
      ) : !known.person.active ? (
        <ScreenState
          icon={icons.removedPerson}
          title={`${known.person.name} is inactive`}
          detail="This person cannot use the company any more."
        />
      ) : known.self ? (
        <ScreenState
          icon={icons.lock}
          title="You cannot do this for yourself"
          detail="Ask another company leader to hand over your work."
        />
      ) : (
        <ScreenState
          icon={icons.lock}
          title="You cannot end this access"
          detail="Only a company leader with a higher role than this person can."
        />
      )}
      {closes || null}
    </PageFrame>
  );
}

function backToPerson(id: string, company: string) {
  if (router.canGoBack()) router.back();
  else router.replace({ pathname: "/people/[id]", params: { id, company } });
}

/** Says why nothing can be sent without internet. */
function useMayGoOn() {
  const { strip } = useConnection();
  const say = useMessage();
  return () => {
    if (!phoneOffline(strip)) return true;
    say({ kind: "failed", title: "No internet", detail: "Your choices stay here. Try again when you are online." });
    return false;
  };
}

function DepartureForm({ person }: { person: PeoplePerson }) {
  const { company } = useWorkspace();
  const say = useMessage();
  const online = useMayGoOn();
  const form = useDeparture(person.id);
  const { context, draft, presented, finishing, checking } = form;
  const stop = useStopAccess(context.data?.people.find(({ id }) => id === person.id));
  const busy = checking || finishing || stop.busy;
  const { freePage, question } = useLeaveQuestion(form.typed && !finishing && !stop.busy, form.discard);
  const [asking, setAsking] = useState<"finish" | "stop" | "forget" | null>(null);
  const [tried, setTried] = useState(false); // Check was pressed: now also show what is missing
  const { name } = person;

  const items = presented?.liveItems ?? [];
  const undecided = items.filter((item) => !form.choiceOf(item));
  const blockers = presented ? blockersOf(presented) : [];
  const history = presented ? historyWords(presented) : "";
  const reasonMissing = !draft.reason.trim();

  function mayGoOn() {
    if (!online()) return false;
    if (form.ready) return true;
    say({ kind: "info", title: "We are checking your access", detail: "Your choices stay here. Try again in a moment." });
    return false;
  }

  function leavePage() {
    freePage();
    backToPerson(person.id, company);
  }

  function look() {
    if (busy) return;
    if (reasonMissing) {
      setTried(true);
      say({ kind: "missing", title: "The reason is missing" });
      return;
    }
    setTried(false);
    if (mayGoOn()) void form.preview(true);
  }

  function check() {
    if (busy) return;
    if (undecided.length) {
      setTried(true);
      say({
        kind: "missing",
        title: undecided.length === 1 ? "1 point has no new person" : `${undecided.length} points have no new person`,
      });
      return;
    }
    if (mayGoOn()) void form.preview();
  }

  function finish() {
    setAsking(null);
    if (!mayGoOn()) return;
    void form.apply(() => {
      say({ kind: "done", title: `${name} has left the company`, detail: items.length ? "The work is handed over." : undefined });
      leavePage();
    });
  }

  function stopNow() {
    setAsking(null);
    if (!mayGoOn()) return;
    void stop.stop(() => {
      form.discard();
      say({ kind: "done", title: "Access stopped", detail: `The open work stays with ${name}.` });
      leavePage();
    });
  }

  if (context.denied)
    return (
      <PageFrame page={PAGE} id={person.id} title={TITLE} offlineTitle={OFFLINE}>
        <ScreenState
          icon={icons.lock}
          title={notAvailableText}
          detail="Your access may have changed. Nothing was sent."
          action={{ label: "Try again", icon: icons.retry, onPress: context.retry }}
        />
      </PageFrame>
    );

  const unknown = form.unknown && !finishing;
  const strip = unknown ? (
    <ActionStrip note="Result not known" noteIcon={icons.question}>
      <Button label="Forget it" onPress={() => setAsking("forget")} />
      <Button label="Check again" kind="primary" icon={icons.retry} onPress={finish} />
    </ActionStrip>
  ) : !presented ? (
    <ActionStrip note="Step 1 of 3" noteIcon={icons.checklist}>
      <Button
        label="Look at open work"
        kind="primary"
        icon={icons.next}
        busy={checking}
        busyLabel="Looking…"
        testID="departure-look"
        onPress={look}
      />
    </ActionStrip>
  ) : form.canFinish || finishing ? (
    <ActionStrip note="Step 3 of 3" noteIcon={icons.checklist}>
      <Button
        label="Finish"
        kind="danger"
        icon={icons.removedPerson}
        busy={finishing}
        busyLabel="Finishing…"
        testID="departure-finish"
        onPress={() => setAsking("finish")}
      />
    </ActionStrip>
  ) : (
    <ActionStrip
      note={undecided.length ? `${items.length - undecided.length} of ${items.length} chosen` : "Step 2 of 3"}
      noteIcon={icons.checklist}
    >
      <Button
        label="Check"
        kind="primary"
        icon={icons.next}
        busy={checking}
        busyLabel="Checking…"
        testID="departure-check"
        onPress={check}
      />
    </ActionStrip>
  );

  return (
    <PageFrame
      page={PAGE}
      id={person.id}
      title={TITLE}
      subtitle={name}
      offlineTitle={OFFLINE}
      testID="departure-page"
      strip={strip}
    >
      <View style={styles.form}>
        {context.error ? (
          <Notice
            kind="red"
            text="We could not check your access. Nothing can be sent before that."
            action={{ label: "Try again", onPress: context.retry }}
          />
        ) : null}
        {unknown ? (
          <Notice
            kind="red"
            text={`No answer came, so we do not know if ${name} has left. Check again sends the same request. Nothing happens twice.`}
          />
        ) : (
          <>
            {form.error ? (
              <Notice
                kind="red"
                text={form.error}
                action={presented && !busy ? { label: "Look at open work again", onPress: look } : undefined}
              />
            ) : null}
            <Field
              label="Reason"
              required
              multiline
              maxLength={REASON_MOST}
              help={presented ? "When you change it, the open work is read again." : "Why the person leaves. It stays in the history."}
              value={draft.reason}
              onChangeText={form.setReason}
              editable={!busy}
              error={tried && reasonMissing ? "Write why the person leaves." : undefined}
              testID="departure-reason"
            />
            {presented ? (
              <>
                {blockers.map((point, index) => (
                  <Notice
                    key={`${point.code}:${index}`}
                    kind="red"
                    text={blockerWords(point)}
                    action={
                      point.projectId
                        ? {
                            label: "Open the project",
                            onPress: () =>
                              router.push({ pathname: "/project/[id]", params: { id: point.projectId!, company } }),
                          }
                        : undefined
                    }
                  />
                ))}
                <View style={styles.part}>
                  <Text accessibilityRole="header" style={styles.heading}>
                    {form.canFinish ? "What will happen" : "Open work"}
                  </Text>
                  {items.length ? (
                    form.canFinish ? (
                      <View style={styles.lines} testID="departure-summary">
                        {items.map((item) => {
                          const choice = form.choiceOf(item);
                          const next = item.candidates.find(({ id }) => id === choice?.newUserId)?.name ?? "No manager";
                          return (
                            <Text key={item.kind + item.sourceId} style={styles.words}>
                              {`${item.title}: ${next}`}
                            </Text>
                          );
                        })}
                      </View>
                    ) : null
                  ) : (
                    <Text style={styles.words}>{blockers.length ? "Nothing to hand over here." : "No open work."}</Text>
                  )}
                  {form.canFinish ? (
                    <Text style={styles.words}>{`${name} loses this company when you finish.`}</Text>
                  ) : null}
                </View>
                {items.map((item) => (
                  <HandoverCard
                    key={item.kind + item.sourceId}
                    item={item}
                    choice={form.choiceOf(item)}
                    missing={tried}
                    editable={!busy && form.ready}
                    onChoose={(newUserId) => form.choose(item, newUserId)}
                    onRoute={(action) => form.chooseRoute(item, action)}
                  />
                ))}
                {history ? (
                  <View style={styles.part}>
                    <Text accessibilityRole="header" style={styles.heading}>
                      Stays as history
                    </Text>
                    <Text style={styles.words}>{`${history}. They keep the name of ${name}.`}</Text>
                  </View>
                ) : null}
              </>
            ) : null}
          </>
        )}

        <View style={styles.part}>
          <Text accessibilityRole="header" style={styles.heading}>
            Stop access at once
          </Text>
          <Text style={styles.words}>
            Without a handover. The open work stays with the person until somebody changes it.
          </Text>
          {stop.failure ? <Notice kind="red" text={refusalText(stop.failure)} /> : null}
          <Button
            label="Stop access now"
            kind="danger"
            icon={icons.notAllowed}
            busy={stop.busy}
            busyLabel="Stopping…"
            testID="departure-stop"
            onPress={() => {
              if (!checking && !finishing) setAsking("stop");
            }}
          />
        </View>
        <CloseAccountPart
          userId={person.id}
          name={name}
          mayGoOn={mayGoOn}
          onClosed={() => {
            form.discard();
            leavePage();
          }}
        />
      </View>

      <ConfirmSheet
        open={asking === "finish"}
        title={`End the access of ${name}?`}
        detail={`${name} loses this company at once and is signed out on all devices. Running calls end. Other companies do not change.`}
        confirmLabel="End access"
        danger
        onConfirm={finish}
        onClose={() => setAsking(null)}
      />
      <ConfirmSheet
        open={asking === "stop"}
        title={`Stop the access of ${name} now?`}
        detail={`${name} loses this company at once and is signed out on all devices. The work is not handed over. Other companies do not change.`}
        confirmLabel="Stop access"
        danger
        onConfirm={stopNow}
        onClose={() => setAsking(null)}
      />
      <ConfirmSheet
        open={asking === "forget"}
        title="Forget this request?"
        detail={`${name} can have left already. Look at the person before you start again.`}
        confirmLabel="Forget it"
        danger
        onConfirm={() => {
          setAsking(null);
          form.abandon();
        }}
        onClose={() => setAsking(null)}
      />
      {question}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  form: { padding: space.lg, paddingBottom: space.xxl, gap: space.xl },
  part: { gap: space.md },
  lines: { gap: space.snug },
  heading: { ...text.section, color: color.ink },
  words: { ...text.body, color: color.ink },
});
