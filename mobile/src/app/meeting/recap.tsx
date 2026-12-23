// Until M9-T15 fills this page, it opens Calendar: a meeting that has ended has its recap there.
// The old page /meeting/[id] shows no recap.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/calendar", params: useLocalSearchParams() }} />;
}
