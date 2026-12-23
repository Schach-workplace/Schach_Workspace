// Until M5-T04 fills this page, it opens Finance (New expense), which checks the right to finance.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  return <Redirect href={{ pathname: "/finance", params: useLocalSearchParams() }} />;
}
