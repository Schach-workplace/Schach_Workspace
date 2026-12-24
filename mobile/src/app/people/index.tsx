import { PeopleGate } from "../../features/people/PeopleGate";
import { PeopleListScreen } from "../../features/people/PeopleListScreen";

export default function Route() {
  return <PeopleGate>{() => <PeopleListScreen />}</PeopleGate>;
}
