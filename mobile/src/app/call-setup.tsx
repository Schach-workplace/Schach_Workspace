// Until M10-T06 fills this page, it opens Account: its tab Notifications registers this phone.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/account", params: useLocalSearchParams() }} />;
}
