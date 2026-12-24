// M7-T09: a page that lies over the conversation closes with the back key of Android, and the chat stays open.
import { useEffect, useRef } from "react";
import { BackHandler, Platform } from "react-native";

export function useBackKey(onBack: () => void) {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  }, [onBack]);
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      latest.current();
      return true;
    });
    return () => listener.remove();
  }, []);
}
