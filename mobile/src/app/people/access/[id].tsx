import { PersonAccessScreen } from "../../../features/people/access/PersonAccessScreen";
import { PeopleGate } from "../../../features/people/PeopleGate";

export default function Route() {
  return <PeopleGate>{(id) => <PersonAccessScreen id={id} />}</PeopleGate>;
}
