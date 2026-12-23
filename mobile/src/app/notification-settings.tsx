// Until M10-T04 fills this page, it opens Account (its tab Notifications).
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/account", params: useLocalSearchParams() }} />;
}
