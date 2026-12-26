// M7-T09: a page that lies over the conversation closes with the back key of Android, and the chat stays open.
// Only while its page is in front: a task that was opened from here closes first, and this page waits below it.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { BackHandler, Platform } from "react-native";

export function useBackKey(onBack: () => void) {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  }, [onBack]);
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return;
      const listener = BackHandler.addEventListener("hardwareBackPress", () => {
        latest.current();
        return true;
      });
      return () => listener.remove();
    }, []),
  );
}
