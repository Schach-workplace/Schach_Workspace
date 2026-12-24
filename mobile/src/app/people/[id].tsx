import { PeopleGate } from "../../features/people/PeopleGate";
import { PersonScreen } from "../../features/people/PersonScreen";

export default function Route() {
  return <PeopleGate>{(id) => <PersonScreen id={id} />}</PeopleGate>;
}
