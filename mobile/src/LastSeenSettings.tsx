import { Box, Text } from "./GluestackUI";
import { ui } from "./ConnectUI";

/** Last seen is enabled for all company members. */
export default function LastSeenSettings() {
  return (
    <Box>
      <Text accessibilityRole="header" style={ui.name}>
        Last seen
      </Text>
      <Text style={ui.subtitle}>
        Always on. While you are offline, people in this company can see when you were last online, to the minute.
      </Text>
    </Box>
  );
}
