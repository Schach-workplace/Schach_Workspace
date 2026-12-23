// Until M6-T08 fills this page, it opens Reports (its tab Saved reports).
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/reports", params: useLocalSearchParams() }} />;
}
