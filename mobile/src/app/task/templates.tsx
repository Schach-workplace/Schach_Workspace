// The templates of the company. With template=<id> or template=new the form of one template.
import { router, useLocalSearchParams } from "expo-router";
import { TaskGate } from "../../features/tasks/TaskGate";
import { TaskTemplatesScreen } from "../../features/tasks/TaskTemplatesScreen";
import { TemplateFormScreen } from "../../features/tasks/TemplateFormScreen";

export default function TaskTemplatesRoute() {
  const { template, kind } = useLocalSearchParams<{ template?: string; kind?: string }>();
  const of = kind === "checklist" ? "checklist" : "task";
  return (
    <TaskGate page="/task/templates" title="Task templates">
      {() =>
        template ? (
          <TemplateFormScreen id={template === "new" ? "" : template} kind={of} />
        ) : (
          <TaskTemplatesScreen kind={of} onKind={(next) => router.setParams({ kind: next })} />
        )
      }
    </TaskGate>
  );
}
