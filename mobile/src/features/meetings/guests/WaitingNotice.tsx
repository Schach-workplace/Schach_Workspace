// M9-T14.4: on the page of a meeting, also before the start: people wait to be let in. Only host and co-hosts see
// it: give it `lobby.host ? lobby.waiting.length : 0`.
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";

export type WaitingNoticeProps = {
  count: number;
  onSee: () => void; // opens the people who wait
};

export function WaitingNotice({ count, onSee }: WaitingNoticeProps) {
  if (count < 1) return null;
  const words = count === 1 ? "1 person is waiting to join" : `${count} people are waiting to join`;
  return <Notice icon={icons.letIn} text={words} action={{ label: "See", spokenLabel: `See who is waiting, ${count}`, onPress: onSee }} />;
}
