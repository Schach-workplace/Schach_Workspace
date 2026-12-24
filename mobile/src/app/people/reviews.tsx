import { PeopleGate } from "../../features/people/PeopleGate";
import { AccessReviewScreen } from "../../features/people/review/AccessReviewScreen";

export default function Route() {
  return <PeopleGate>{() => <AccessReviewScreen />}</PeopleGate>;
}
