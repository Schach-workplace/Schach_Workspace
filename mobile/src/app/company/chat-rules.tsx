// Until M11-T06 fills this page, it opens People: the rules are in the sheet Connect policy there.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/people", params: useLocalSearchParams() }} />;
}
