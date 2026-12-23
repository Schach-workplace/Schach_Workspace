// Until M9-T07 fills this page, it opens Calendar, which lists the meetings today.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/calendar", params: useLocalSearchParams() }} />;
}
