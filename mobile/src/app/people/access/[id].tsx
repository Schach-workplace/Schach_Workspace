// Until M11-T11 fills this page, it opens the person (Edit company access), which checks the right.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/people/[id]", params: useLocalSearchParams() }} />;
}
