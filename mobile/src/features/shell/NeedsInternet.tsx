import { Platform } from "react-native";
import { ScreenState } from "../../ui/ScreenState";
import { icons } from "../../ui/icons";
import { openNetworkSettings } from "./useConnection";

export type NeedsInternetProps = {
  title: string; // "KPIs need internet"
  // nothingSaved: no data of this page is on the phone. accessUnknown: the check of the access got no answer
  reason?: "nothingSaved" | "accessUnknown";
  onRetry: () => void;
};

// M2-T05.5: the whole page when there is no internet and nothing to show (NetEmpty).
export function NeedsInternet({ title, reason = "nothingSaved", onRetry }: NeedsInternetProps) {
  const tryAgain = { label: "Try again", icon: icons.retry, onPress: onRetry };
  if (reason === "accessUnknown")
    return (
      <ScreenState
        icon={icons.lock}
        title="We could not check your access"
        detail="Check your internet, then try again."
        action={tryAgain}
      />
    );
  return (
    <ScreenState
      icon={icons.offline}
      title={title}
      detail="Nothing is saved on this phone yet. Turn on mobile data or Wi-Fi, then try again."
      action={tryAgain}
      // An iPhone lets an app open only its own settings page, so no button there.
      secondAction={
        Platform.OS === "android"
          ? { label: "Open phone settings", icon: icons.settings, onPress: () => void openNetworkSettings() }
          : undefined
      }
    />
  );
}
