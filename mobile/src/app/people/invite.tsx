// Until M11-T12 fills this page, it opens People (Invite by email), which checks the right.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/people", params: useLocalSearchParams() }} />;
}
