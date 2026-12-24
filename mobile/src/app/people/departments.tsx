import { DepartmentsScreen } from "../../features/people/departments/DepartmentsScreen";
import { PeopleGate } from "../../features/people/PeopleGate";

export default function Route() {
  return <PeopleGate>{() => <DepartmentsScreen />}</PeopleGate>;
}
