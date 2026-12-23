// Until M9-T06 fills this page, it opens Calendar, where a meeting is planned today.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/calendar", params: useLocalSearchParams() }} />;
}
