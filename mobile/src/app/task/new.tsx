// Until M4-T01 fills this page, it opens the old form on Tasks. The form needs the company in the link.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/(tabs)/work", params: { ...useLocalSearchParams(), create: "1" } }} />;
}
