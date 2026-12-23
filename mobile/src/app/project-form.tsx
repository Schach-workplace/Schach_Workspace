// Until M11-T20 fills this page, it opens the project to edit, or the project list to make a new one.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  const params = useLocalSearchParams();
  return <Redirect href={{ pathname: params.id ? "/project/[id]" : "/(tabs)/project-list", params }} />;
}
