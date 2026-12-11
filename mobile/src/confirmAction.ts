import { Alert } from "react-native";
import type { ConfirmationOptions } from "../../shared/auth/confirmation";

let awaitingResponse = false;

export function confirmAction({
  title,
  description,
  confirmLabel,
}: ConfirmationOptions): Promise<boolean> {
  if (awaitingResponse) return Promise.resolve(false);
  awaitingResponse = true;
  return new Promise((resolve) => {
    let answered = false;
    function finish(confirmed: boolean) {
      if (answered) return;
      answered = true;
      awaitingResponse = false;
      resolve(confirmed);
    }

    Alert.alert(
      title,
      description,
      [
        { text: "Cancel", style: "cancel", onPress: () => finish(false) },
        {
          text: confirmLabel,
          style: "destructive",
          onPress: () => finish(true),
        },
      ],
      { cancelable: true, onDismiss: () => finish(false) },
    );
  });
}
