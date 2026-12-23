// Until M6-T02 fills this page, it opens Goals, where the numbers are today.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/goals", params: useLocalSearchParams() }} />;
}
