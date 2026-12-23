// Until M4-T09 fills this page, it opens the task, which has its proof.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  const params = useLocalSearchParams();
  return <Redirect href={{ pathname: params.id ? "/task/[id]" : "/(tabs)/work", params }} />;
}
