// Until M11-T28 fills this page, it opens Knowledge. The old list cannot open one guide by its ID.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/knowledge", params: useLocalSearchParams() }} />;
}
