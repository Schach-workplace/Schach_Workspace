// The pages of calls and meetings with fixed values, each in a window of its own as on the phone. They need no call,
// so they can be compared with docs/mobile-design/pictures. The name of the button is the name of the drawing.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { Button } from "../../ui/Button";
import { space } from "../../ui/theme";
import { CallPage } from "../calls/parts/CallSurface";
import { CALL_SCREENS, CALL_STATES, type Example } from "./callScreens";
import { MEETING_SCREENS, MEETING_STATES } from "./meetingScreens";
import { Part } from "./Show";

// The status bar of the drawings
const INSETS = { top: 44, right: 0, bottom: 0, left: 0 };
const GROUPS = [
  { name: "Calls", examples: CALL_SCREENS },
  { name: "Calls, more states", examples: CALL_STATES },
  { name: "Meetings", examples: MEETING_SCREENS },
  { name: "Meetings, more states", examples: MEETING_STATES },
];

export function CallScreensGroup() {
  const [open, setOpen] = useState<Example | null>(null);
  const page = open?.draw();
  return (
    <>
      {GROUPS.map(({ name, examples }) => (
        <Part key={name} name={name}>
          <View style={styles.names}>
            {Object.entries(examples).map(([title, example]) => (
              <Button key={title} label={title} onPress={() => setOpen(example)} testID={`screen-${title}`} />
            ))}
          </View>
        </Part>
      ))}
      <SafeAreaInsetsContext.Provider value={INSETS}>
        {open?.bare ? page : open ? <CallPage onBack={() => setOpen(null)}>{page}</CallPage> : null}
      </SafeAreaInsetsContext.Provider>
    </>
  );
}

const styles = StyleSheet.create({
  names: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md },
});
