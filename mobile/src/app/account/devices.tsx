// Until M11-T04 fills this page, it opens Account (its tab Devices).
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/account", params: useLocalSearchParams() }} />;
}
