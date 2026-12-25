// M11-T30.2 and .4: the page Development. The newest own plan is open; other own plans and the plans of the people
// whom this person mentors are chips above it. New plan and Edit plan open in its place, Write feedback over it.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { FilterChip } from "../../ui/FilterChip";
import { FloatingButton } from "../../ui/FloatingButton";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { Sheet } from "../../ui/Sheet";
import { space } from "../../ui/theme";
import { firstName } from "../home/homeParts";
import { notAvailableText } from "../shell/accessRule";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { DevelopmentFormScreen } from "./DevelopmentFormScreen";
import { MentorFeedbackSheet } from "./MentorFeedbackSheet";
import { PlanDetails } from "./PlanDetails";
import { useDevelopmentPage, type DevelopmentForm } from "./useDevelopment";

export type DevelopmentScreenProps = {
  chosen: string; // ID of the plan that the person chose, or ""
  onChoose: (plan: string) => void;
  form?: DevelopmentForm | null; // the open form
  onForm: (form: DevelopmentForm) => void;
  onCloseForm?: () => void;
  /** The server saved the plan or the feedback. The rest of the app reads again only after this. */
  onCommitted?: (plan: string) => void;
};

export function DevelopmentScreen(props: DevelopmentScreenProps) {
  const { work } = useWorkspace();
  if (!work) return null; // the check of the access stands in front of this page
  return <DevelopmentPage {...props} work={work} />;
}

const nothing = () => {};

function DevelopmentPage({
  chosen, onChoose, form = null, onForm, onCloseForm = nothing, onCommitted = nothing, work,
}: DevelopmentScreenProps & { work: WorkData }) {
  const me = work.me.id;
  const page = useDevelopmentPage(chosen, me);
  const { plans, groups, id, detail, formPilots, asked, readAgain } = page;
  const [olderOpen, setOlderOpen] = useState(false);

  const writes = work.me.role !== "viewer";
  const canWrite = writes && formPilots.length > 0;
  const shown = detail.data;
  const plan = shown?.plan;
  const nameOf = (person: string) => work.people.find((one) => one.id === person)?.name ?? "Somebody";
  const edit = shown?.canEdit && canWrite ? () => onForm({ kind: "edit", plan: id }) : undefined;
  const newPlan = {
    label: "New plan",
    icon: icons.add,
    testID: "development-new",
    onPress: () => onForm({ kind: "new" }),
  };
  const tryAgain = { label: "Try again", icon: icons.retry, onPress: readAgain };

  // A form whose plan or choices the server refuses goes away for good, also when the access comes back
  const [refused, setRefused] = useState<DevelopmentForm | null>(null);
  const gone = plans.problem === "denied" || detail.problem === "denied";
  const formGone = form && ((form.kind !== "new" && gone) || (form.kind !== "feedback" && page.catalogDenied));
  if (formGone && form !== refused) setRefused(form);
  const openForm = form === refused ? null : form;
  const editing = openForm?.kind === "edit" && openForm.plan === id && !!edit && !!plan;
  if ((openForm?.kind === "new" && canWrite) || editing)
    return (
      <DevelopmentFormScreen
        key={editing ? id : "new"}
        plan={editing ? plan : undefined}
        pilots={formPilots}
        onClose={onCloseForm}
        onCommitted={onCommitted}
        onSaved={readAgain}
      />
    );

  function chips() {
    if (!groups) return null;
    const { own, others, older } = groups;
    const isOlder = older.some((one) => one.id === id);
    if (own.length < 2 && !others.length && !isOlder) return null;
    return (
      <View accessibilityRole="radiogroup" accessibilityLabel="Plans" style={styles.chips}>
        {own.length ? null : <FilterChip choice="one" label="My plan" on={!id} onPress={() => onChoose("")} />}
        {own.map((one) => (
          <FilterChip key={one.id} choice="one" label={one.title} on={one.id === id} onPress={() => onChoose(one.id)} />
        ))}
        {others.map((one) => (
          <FilterChip
            key={one.id}
            choice="one"
            label={`${nameOf(one.ownerId)}: ${one.title}`}
            on={one.id === id}
            onPress={() => onChoose(one.id)}
          />
        ))}
      </View>
    );
  }

  function content() {
    if (!groups) {
      if (asked || !plans.problem) return <Loading label="Loading your plan" />;
      if (plans.problem === "denied")
        return (
          <ScreenState
            icon={icons.lock}
            title="You cannot open Development"
            detail="Your access may have changed. Try again, or ask the person who manages the company."
            action={tryAgain}
          />
        );
      return (
        <ScreenState
          icon={icons.failed}
          title="Your plan did not load"
          detail="Check your internet, then try again."
          action={tryAgain}
        />
      );
    }
    if (!id)
      return (
        <ScreenState
          icon={icons.development}
          title={groups.older.length ? "No active plan" : "No plan yet"}
          detail={
            writes
              ? "A plan has your goal, your steps and a mentor. Only you and your mentor can read it."
              : "You can look at Development, but not make a plan."
          }
        />
      );
    if (shown)
      return (
        <PlanDetails
          key={id}
          detail={shown}
          pilots={formPilots}
          work={work}
          onChooseMentor={edit}
          onReadAgain={readAgain}
        />
      );
    if (asked || !detail.problem) return <Loading label="Loading the plan" />;
    if (detail.problem === "denied")
      return (
        <ScreenState
          icon={icons.lock}
          title={notAvailableText}
          detail="Only the person and the mentor can read a plan."
          action={tryAgain}
        />
      );
    return (
      <ScreenState
        icon={icons.failed}
        title="The plan did not load"
        detail="Check your internet, then try again."
        action={tryAgain}
      />
    );
  }

  const old = groups && (plans.problem === "failed" || (shown && detail.problem === "failed"));
  const strip = shown?.canReview ? (
    <ActionStrip aboveTabs note={`${firstName(nameOf(shown.plan.ownerId))} can read it`} noteIcon={icons.info}>
      <Button
        kind="primary"
        label="Write feedback"
        icon={icons.message}
        testID="development-feedback"
        onPress={() => onForm({ kind: "feedback", plan: id })}
      />
    </ActionStrip>
  ) : undefined;

  return (
    <PageFrame
      page="/growth"
      title="Development"
      subtitle={plan?.title}
      actions={[
        ...(canWrite && id ? [newPlan] : []),
        ...(edit ? [{ icon: icons.edit, label: "Edit plan", testID: "development-edit", onPress: edit }] : []),
      ]}
      onRefresh={readAgain}
      refreshing={asked && !!groups}
      floating={canWrite && groups && !id ? <FloatingButton main={newPlan} /> : undefined}
      strip={strip}
      testID="development-page"
    >
      {chips()}
      {old ? (
        <View style={styles.notice}>
          <Notice
            kind="red"
            text="This may be old. The newest answer did not arrive."
            action={{ label: "Try again", onPress: readAgain }}
          />
        </View>
      ) : null}
      {writes && groups && page.catalogDenied ? (
        <View style={styles.notice}>
          <Notice
            kind="red"
            text="You cannot make or change a plan now. Your access may have changed."
            action={{ label: "Try again", spokenLabel: "Load the list of skills again", onPress: readAgain }}
          />
        </View>
      ) : null}
      {writes && page.catalogFailed ? (
        <View style={styles.notice}>
          <Notice
            kind="red"
            text="You cannot make or change a plan now. The list of skills did not load."
            action={{ label: "Try again", spokenLabel: "Load the list of skills again", onPress: readAgain }}
          />
        </View>
      ) : null}
      {content()}
      {groups?.older.length ? (
        <>
          <View style={styles.older}>
            <ListRow
              first
              title="Older plans"
              second={groups.older.length === 1 ? "1 plan" : `${groups.older.length} plans`}
              testID="development-older"
              onPress={() => setOlderOpen(true)}
            />
          </View>
          <Sheet open={olderOpen} title="Older plans" onClose={() => setOlderOpen(false)}>
            {groups.older.map((one, at) => (
              <ListRow
                key={one.id}
                first={!at}
                title={one.title}
                second={one.ownerId === me ? one.careerRole : `Plan of ${nameOf(one.ownerId)}`}
                chosen={one.id === id}
                onPress={() => {
                  setOlderOpen(false);
                  onChoose(one.id);
                }}
              />
            ))}
          </Sheet>
        </>
      ) : null}
      {openForm?.kind === "feedback" && openForm.plan === id && shown ? (
        <MentorFeedbackSheet
          key={`feedback-${id}`}
          plan={shown.plan}
          person={nameOf(shown.plan.ownerId)}
          open={shown.canReview}
          onClose={onCloseForm}
          onCommitted={onCommitted}
          onSaved={readAgain}
        />
      ) : null}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  chips: {
    paddingTop: space.wide,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  notice: { paddingTop: space.wide, paddingHorizontal: space.lg },
  older: { paddingTop: space.sm, paddingBottom: space.lg },
});
