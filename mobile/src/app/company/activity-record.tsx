// Until M11-T07 fills this page, it opens People: the record is in the sheet Connect policy there.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/people", params: useLocalSearchParams() }} />;
}
