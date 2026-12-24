import { InvitePersonScreen } from "../../features/people/invite/InvitePersonScreen";
import { PeopleGate } from "../../features/people/PeopleGate";

export default function Route() {
  return <PeopleGate>{(id) => <InvitePersonScreen id={id} />}</PeopleGate>;
}
