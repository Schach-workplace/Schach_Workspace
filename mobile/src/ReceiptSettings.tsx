import { Box, Text } from "./GluestackUI";
import { ui } from "./ConnectUI";

/** The company-wide receipt policy applies to DMs and small private groups. */
export default function ReceiptSettings({ limited }: { limited?: boolean }) {
  return (
    <Box>
      <Text accessibilityRole="header" style={ui.name}>
        Read receipts
      </Text>
      <Text style={ui.subtitle}>
        Always on. People in direct messages and groups of up to 8 can see when you have read their messages.
        {limited ? " This conversation is too large to show read receipts." : ""}
      </Text>
    </Box>
  );
}
