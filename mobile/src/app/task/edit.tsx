// Until M4-T07 fills this page, it opens the task, which is edited in its own page today.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  const params = useLocalSearchParams();
  return <Redirect href={{ pathname: params.id ? "/task/[id]" : "/(tabs)/work", params }} />;
}
