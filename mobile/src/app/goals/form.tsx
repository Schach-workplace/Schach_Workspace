// Until M6-T04 fills this page, it opens the goal to edit, or the goal list to make a new one.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  const params = useLocalSearchParams();
  return <Redirect href={{ pathname: params.id ? "/goals/[id]" : "/goals", params }} />;
}
