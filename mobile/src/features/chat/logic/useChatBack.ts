// M7-T06: the way out of a chat: the page before it, or the list of chats when the chat was opened from an
// alert or a link. The arrow and the Android back key do the same.
import { router, useFocusEffect, useNavigation } from "expo-router";
import { useCallback } from "react";
import { BackHandler, Platform } from "react-native";

type History = { index?: number; routes: readonly Place[] };
type Place = { name: string; state?: History };

/** The name of the page before this one; the tabs are one page of the stack. */
function pageBefore(state: History | undefined): string | undefined {
  let place = state?.routes[(state.index ?? 0) - 1];
  while (place?.state) place = place.state.routes[place.state.index ?? 0];
  return place?.name;
}

export function useChatBack(company: string) {
  const before = pageBefore(useNavigation().getState());
  const back = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: "/(tabs)/chats", params: { company } });
  }, [company]);
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return;
      const listener = BackHandler.addEventListener("hardwareBackPress", () => {
        back();
        return true;
      });
      return () => listener.remove();
    }, [back]),
  );
  return { back, label: !before || before === "chats" ? "Back to chats" : "Back" };
}
