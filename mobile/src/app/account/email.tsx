// Until M11-T03 fills this page, it opens Account (the email is on its first tab).
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/account", params: useLocalSearchParams() }} />;
}
