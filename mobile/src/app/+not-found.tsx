// An address that the app does not know, for example an old link. Without this file the router shows its own black
// page outside of _layout.tsx: the whole app closes, and a running call and typed text are lost.
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { backOrReplace } from "../backNavigation";
import { unknownAddressMessage } from "../features/shell/messages";
import { tabHref } from "../features/shell/tabs";
import { useMessage } from "../ui/Message";
import { color } from "../ui/theme";

/** The person stays where they were, or comes to Home, and reads why. */
export default function UnknownAddress() {
  const say = useMessage();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    backOrReplace(tabHref("home"));
    say(unknownAddressMessage);
  }, [say]);
  return <View style={{ flex: 1, backgroundColor: color.page }} />;
}
