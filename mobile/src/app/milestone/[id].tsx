// Until M11-T21 fills this page, it opens the project of the milestone.
// A link should carry the project; without it only the project list can open.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  const params = useLocalSearchParams();
  if (!params.project) return <Redirect href={{ pathname: "/(tabs)/project-list", params }} />;
  return (
    <Redirect href={{ pathname: "/project/[id]", params: { ...params, id: params.project, milestone: params.id } }} />
  );
}
