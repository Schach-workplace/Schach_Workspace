import { PeopleGate } from "../../features/people/PeopleGate";
import { PresetsScreen } from "../../features/people/presets/PresetsScreen";

export default function Route() {
  return <PeopleGate>{(id) => <PresetsScreen id={id} />}</PeopleGate>;
}
