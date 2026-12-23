// Until M4-T08 fills this page, it opens the task, which has its comments and history.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  const params = useLocalSearchParams();
  return <Redirect href={{ pathname: params.id ? "/task/[id]" : "/(tabs)/work", params }} />;
}
