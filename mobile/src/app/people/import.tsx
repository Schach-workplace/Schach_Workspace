import { BulkImportScreen } from "../../features/people/bulk/BulkImportScreen";
import { PeopleGate } from "../../features/people/PeopleGate";

export default function Route() {
  return <PeopleGate>{() => <BulkImportScreen />}</PeopleGate>;
}
