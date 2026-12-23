// Until M11-T10 fills this page, it opens People, where the departments open as a sheet.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/people", params: useLocalSearchParams() }} />;
}
