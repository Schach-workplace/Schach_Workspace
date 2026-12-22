import { printAsync } from "expo-print";

export async function printPage(html: string, current: () => boolean) {
  if (current()) await printAsync({ html });
}
