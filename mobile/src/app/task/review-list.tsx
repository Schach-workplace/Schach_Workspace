// Until M4-T09 fills this page, it opens Tasks (its view Awaiting review).
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/(tabs)/work", params: useLocalSearchParams() }} />;
}
