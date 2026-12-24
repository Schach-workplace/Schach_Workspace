// M9-T10.4: Mute all asks one thing: may people turn their microphone on again?
import { useState } from "react";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { OnOff } from "../../../ui/OnOff";
import { Sheet } from "../../../ui/Sheet";

export type MuteAllSheetProps = {
  onClose: () => void;
  onMute: (mayTurnOn: boolean) => void;
  busy: boolean;
  error?: string;
};

export function MuteAllSheet({ onClose, onMute, busy, error }: MuteAllSheetProps) {
  const [mayTurnOn, setMayTurnOn] = useState(true);
  return (
    <Sheet
      open
      title="Mute all?"
      onClose={onClose}
      busy={busy}
      error={error}
      actions={
        <>
          {busy ? null : <Button icon={icons.back} label="Go back" onPress={onClose} />}
          <Button
            kind="primary"
            icon={icons.micOff}
            label="Mute all"
            busy={busy}
            onPress={() => onMute(mayTurnOn)}
            testID="meeting-mute-all-now"
          />
        </>
      }
    >
      <OnOff
        label="People may turn it on again"
        detail={mayTurnOn ? "Everybody can speak again when they want" : "Only you and the co-hosts can speak"}
        value={mayTurnOn}
        onChange={setMayTurnOn}
        busy={busy}
      />
    </Sheet>
  );
}
