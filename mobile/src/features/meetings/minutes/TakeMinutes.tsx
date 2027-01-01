// No drawing: follows NewMeeting, like "Guests can join"
// The switch of one meeting. The form cannot know the switch of the company: only its admins may read that. So the
// words say that both count.
import { Card } from "../../../ui/Card";
import { OnOff } from "../../../ui/OnOff";

export type TakeMinutesProps = { value: boolean; onChange: (value: boolean) => void };

export function TakeMinutes({ value, onChange }: TakeMinutesProps) {
  return (
    <Card>
      <OnOff
        inCard
        label="Take minutes"
        detail={
          value
            ? "What people say is written down, when your company has minutes on. Everybody who takes part gets them."
            : "This meeting is not written down."
        }
        value={value}
        onChange={onChange}
      />
    </Card>
  );
}
