// Until M11-T08 fills this page, it opens Company settings (Edit details).
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/company-settings", params: useLocalSearchParams() }} />;
}
