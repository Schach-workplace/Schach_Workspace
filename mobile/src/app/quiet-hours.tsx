// Until M10-T05 fills this page, it opens Account (Quiet hours are on its tab Notifications).
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/account", params: useLocalSearchParams() }} />;
}
