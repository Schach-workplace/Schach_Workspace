// No drawing: follows Tasks
import { router } from "expo-router";
import { StyleSheet, View } from "react-native";
import type { TaskTemplateView } from "../../../../shared/business/types";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { FloatingButton } from "../../ui/FloatingButton";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { LoadMore, useRowsInSteps } from "../../ui/loadMore";
import { Meta } from "../../ui/Meta";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { space } from "../../ui/theme";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { mayCreateTask, mayManageTemplate } from "./taskPeople";
import type { TemplateKind } from "./templateModel";
import { useTaskTemplates } from "./useTaskTemplates";

const PAGE = { page: "/task/templates", title: "Task templates" };
const KINDS = [
  { value: "task", label: "Tasks" },
  { value: "checklist", label: "Checklists" },
] as const;

export type TaskTemplatesScreenProps = { kind: TemplateKind; onKind: (kind: TemplateKind) => void };

export function TaskTemplatesScreen({ kind, onKind }: TaskTemplatesScreenProps) {
  const { company, work } = useWorkspace();
  if (!work || !mayCreateTask(work))
    return (
      <PageFrame {...PAGE}>
        <ScreenState icon={icons.lock} title="You cannot change templates" detail="With your role you can look at tasks." />
      </PageFrame>
    );
  return (
    <PageFrame
      {...PAGE}
      floating={
        <FloatingButton
          main={{
            label: kind === "task" ? "New template" : "New checklist",
            icon: icons.add,
            testID: "template-new",
            onPress: () => router.push({ pathname: "/task/templates", params: { company, kind, template: "new" } }),
          }}
        />
      }
    >
      <View style={styles.switch}>
        <ChoiceSwitch<TemplateKind> label="What to show" options={KINDS} value={kind} onChange={onKind} />
      </View>
      <TemplateList key={kind} kind={kind} />
    </PageFrame>
  );
}

function TemplateList({ kind }: { kind: TemplateKind }) {
  const { company, work } = useWorkspace();
  const { templates, failed, retry } = useTaskTemplates(kind, true, true);
  const active = templates?.filter((one) => !one.archived) ?? [];
  const archived = templates?.filter((one) => one.archived) ?? [];
  // One count for both lists, so that new rows always come at the end of the page
  const steps = useRowsInSteps([...active, ...archived]);
  if (failed)
    return (
      <ScreenState
        icon={icons.missing}
        title="The templates did not load"
        detail="Check your connection."
        action={{ label: "Try again", icon: icons.retry, onPress: retry }}
      />
    );
  if (!templates) return <Loading label="Loading the templates" />;
  if (!templates.length)
    return kind === "task" ? (
      <ScreenState icon={icons.template} title="No templates yet" detail="A template fills most of a new task for you." />
    ) : (
      <ScreenState icon={icons.checklist} title="No checklists yet" detail="Save the checks that you need again and again." />
    );

  const row = (template: TaskTemplateView, at: number) => {
    const { id, name, scopeOwnerId, scopeDepartmentId, defaults } = template;
    const person = work?.people.find((one) => one.id === scopeOwnerId)?.name ?? "Somebody who left";
    const count = defaults.checklist?.length ?? 0;
    const checks = count === 1 ? "1 check" : `${count} checks`;
    const locked = !work || !mayManageTemplate(work, scopeOwnerId, scopeDepartmentId);
    return (
      <ListRow
        key={id}
        title={name}
        lead={<IconBox icon={kind === "task" ? icons.template : icons.checklist} />}
        second={
          <>
            <Meta icon={icons.person}>{person}</Meta>
            <Meta icon={icons.checkEmpty}>{checks}</Meta>
            {locked ? <Meta icon={icons.lock}>Only to look at</Meta> : null}
          </>
        }
        spokenLabel={[name, `for ${person}`, checks, locked && "only to look at"].filter(Boolean).join(", ")}
        first={at === 0}
        testID="template-row"
        onPress={() => router.push({ pathname: "/task/templates", params: { company, kind, template: id } })}
      />
    );
  };
  const shownArchived = archived.slice(0, Math.max(0, steps.rows.length - active.length));
  return (
    <>
      {active.slice(0, steps.rows.length).map(row)}
      {shownArchived.length ? (
        <>
          <SectionTitle title="Archived" />
          {shownArchived.map(row)}
        </>
      ) : null}
      <LoadMore more={steps.more} load={steps.showMore} testID="templates-more" />
    </>
  );
}

const styles = StyleSheet.create({
  switch: { paddingVertical: space.md, paddingHorizontal: space.lg },
});
