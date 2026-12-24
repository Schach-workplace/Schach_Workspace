// M5-T01.4 (G-INBOX-A18): no alerts for some time. The server pauses alerts for work and for chat together.
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { dndUntil } from "../../../../shared/communication/notifications";
import { setDnd } from "../../notifications";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Sheet } from "../../ui/Sheet";

export type PauseAlertsSheetProps = {
  open: boolean;
  onClose: () => void;
  company: string;
  paused: boolean;
  /** Reads the Inbox again, so that its link says the new time. */
  onChanged: () => Promise<void>;
};

const HOUR = 60;

export function PauseAlertsSheet({ open, onClose, company, paused, onChanged }: PauseAlertsSheetProps) {
  const say = useMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function close() {
    setError("");
    onClose();
  }

  async function change(pause: boolean, minutes?: number) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await setDnd(company, pause, minutes ? dndUntil(minutes) : undefined);
      await onChanged();
      if (!alive.current) return;
      say({
        kind: "done",
        title: pause ? "Alerts are paused" : "Alerts are on again",
        detail: pause
          ? minutes
            ? `They come back in ${minutes === HOUR ? "1 hour" : `${minutes / HOUR} hours`}.`
            : "Turn them on again here when you want."
          : undefined,
      });
      close();
    } catch (failure) {
      if (!alive.current) return;
      const offline = (failure as { status?: unknown } | null)?.status === 0;
      setError(offline ? "This needs internet. Nothing was changed." : "It did not work. Try again in a moment.");
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  return (
    <Sheet open={open} title={paused ? "Alerts are paused" : "Pause alerts"} onClose={close} busy={busy} error={error || undefined}>
      {busy ? (
        <Loading label="Saving" />
      ) : (
        <>
          {paused ? (
            <MenuRow
              icon={icons.inbox}
              label="Turn on"
              detail="You get alerts again at once"
              onPress={() => void change(false)}
              testID="inbox-pause-off"
            />
          ) : (
            <>
              <MenuRow icon={icons.time} label="1 hour" onPress={() => void change(true, HOUR)} testID="inbox-pause-1" />
              <MenuRow icon={icons.time} label="8 hours" onPress={() => void change(true, 8 * HOUR)} testID="inbox-pause-8" />
              <MenuRow
                icon={icons.pauseAlerts}
                label="Until I turn it on again"
                onPress={() => void change(true)}
                testID="inbox-pause-open"
              />
            </>
          )}
          <MenuRow
            icon={icons.settings}
            label="More settings"
            onPress={() => {
              close();
              router.push({ pathname: "/notification-settings", params: { company } });
            }}
            testID="inbox-pause-settings"
          />
        </>
      )}
    </Sheet>
  );
}
