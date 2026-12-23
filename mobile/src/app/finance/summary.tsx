// Until M5-T08 fills this page, it opens Finance (Finance tools, Financial year summary).
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/finance", params: useLocalSearchParams() }} />;
}
