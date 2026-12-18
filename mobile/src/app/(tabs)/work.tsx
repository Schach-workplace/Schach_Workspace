import { router, useLocalSearchParams } from "expo-router";
import WorkScreen from "../../WorkScreen";

export default function WorkRoute() {
  const { company, create, project } = useLocalSearchParams<{
    company?: string;
    create?: string;
    project?: string;
  }>();
  return (
    <WorkScreen
      taskComposerRequest={
        company && create === "1"
          ? { company, project, onHandled: () => router.setParams({ create: "", project: "" }) }
          : undefined
      }
    />
  );
}
