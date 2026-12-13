import { router, useLocalSearchParams } from "expo-router";
import WorkScreen from "../../WorkScreen";

export default function WorkRoute() {
  const { company, create } = useLocalSearchParams<{
    company?: string;
    create?: string;
  }>();
  return (
    <WorkScreen
      taskComposerRequest={
        company && create === "1"
          ? { company, onHandled: () => router.setParams({ create: "" }) }
          : undefined
      }
    />
  );
}
