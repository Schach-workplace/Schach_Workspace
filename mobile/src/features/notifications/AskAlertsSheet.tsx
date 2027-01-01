// M10-T03.4 (G-NOTIF-C08): after the first sign-in one short explanation, then the question of the phone.
// For the app layout, inside of the message provider.
import { useEffect, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { Button } from "../../ui/Button";
import { useMessage } from "../../ui/Message";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { splitSentence } from "../shell/messages";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { allowAlerts, rememberAsked, shouldAskForAlerts } from "./allowAlerts";

// The person sees Home first, and then the question
const WAIT_MS = 1500;

/** openingOver: a slow start makes the opening longer, so only the opening itself knows when the page is free. */
export function AskAlertsSheet({ openingOver }: { openingOver: boolean }) {
  const w = useWorkspace();
  const say = useMessage();
  const userId = w.session?.user.id ?? "";
  const calm = openingOver && w.onScreen && !!w.company && !!w.device && !w.call;
  const [askFor, setAskFor] = useState(""); // the person who gets the question
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!calm || !userId) return;
    let live = true;
    const timer = setTimeout(() => {
      shouldAskForAlerts(userId).then(
        (ask) => {
          if (live && ask) setAskFor(userId);
        },
        () => {}, // the next start asks
      );
    }, WAIT_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [calm, userId]);

  const close = (note: "later" | "asked") => {
    setAskFor("");
    void rememberAsked(userId, note);
  };
  const later = () => close("later");
  const allow = async () => {
    setBusy(true);
    try {
      if ((await allowAlerts(w.registerDevice)) === "refused")
        say({
          kind: "info",
          title: "Notifications are off",
          detail: "You can turn them on later in More, Calls on this phone.",
        });
    } catch (e) {
      say({
        kind: "failed",
        ...splitSentence((e as Error).message),
        action: { label: "Try again", onPress: () => void allow() },
      });
    } finally {
      setBusy(false);
      close("asked");
    }
  };

  return (
    <Sheet
      open={!!askFor && askFor === userId && !w.call}
      title="Hear calls and messages"
      onClose={later}
      busy={busy}
      actions={
        <>
          <Button label="Not now" onPress={later} testID="ask-alerts-later" />
          <Button kind="primary" label="Allow" onPress={() => void allow()} busy={busy} testID="ask-alerts-allow" />
        </>
      }
    >
      <Text style={styles.words}>
        Allow notifications, so that you hear a call and see new messages and tasks while the app is closed. The words
        of a message do not show on the lock screen.
      </Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  words: { ...text.body, color: color.ink, paddingHorizontal: space.lg, paddingBottom: space.lg },
});
