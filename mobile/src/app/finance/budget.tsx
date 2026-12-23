// Until M5-T08 fills this page, it opens Finance (Finance tools, Manage budgets and categories).
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/finance", params: useLocalSearchParams() }} />;
}
