// Until M6-T07 fills this page, it opens Reports (its tab Ask about tasks, when the server offers it).
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/reports", params: useLocalSearchParams() }} />;
}
