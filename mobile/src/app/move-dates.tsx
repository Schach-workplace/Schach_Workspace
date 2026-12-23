// Until M11-T32 fills this page, it opens the project, or Planning: both can move several dates today.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  const params = useLocalSearchParams();
  if (!params.project) return <Redirect href={{ pathname: "/planning", params }} />;
  return <Redirect href={{ pathname: "/project/[id]", params: { ...params, id: params.project } }} />;
}
