import { DepartureScreen } from "../../../features/people/leave/DepartureScreen";
import { PeopleGate } from "../../../features/people/PeopleGate";

export default function Route() {
  return <PeopleGate>{(id) => <DepartureScreen id={id} />}</PeopleGate>;
}
