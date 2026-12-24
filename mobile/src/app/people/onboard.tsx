import { AddPersonScreen } from "../../features/people/add/AddPersonScreen";
import { PeopleGate } from "../../features/people/PeopleGate";

export default function Route() {
  return <PeopleGate>{() => <AddPersonScreen />}</PeopleGate>;
}
