// Until M3-T04 fills this page, it opens Tasks, the page with a search field for work.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/(tabs)/work", params: useLocalSearchParams() }} />;
}
