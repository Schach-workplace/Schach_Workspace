// Until M5-T05 fills this page, it opens the expense, which has its receipts.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function Route() {
  const params = useLocalSearchParams();
  return <Redirect href={{ pathname: params.id ? "/expense/[id]" : "/finance", params }} />;
}
