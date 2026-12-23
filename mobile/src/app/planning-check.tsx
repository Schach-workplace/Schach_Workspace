// Until M11-T23 fills this page, it opens Planning, which shows the warnings of the plan.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/planning", params: useLocalSearchParams() }} />;
}
