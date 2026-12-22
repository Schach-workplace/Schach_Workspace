import { useState } from "react";
import { Text } from "./GluestackUI";
import { client } from "./client";
import { colors } from "./mobileTheme";

type Destination = { page: "connect"; company: string; conversation: string } | { page: "reports" | "people" };

// Open a signed-in web surface on this server only. Authentication stays in the browser.
export function workspacePage(endpoint: string, action: Destination) {
  try {
    const url = new URL(endpoint);
    if (
      url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
      return "";
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/") return "";
    if (action.page !== "connect") return url.origin + "/#" + action.page;
    if (!action.company || !action.conversation) return "";
    return (
      url.origin +
      "/#connect?company=" +
      encodeURIComponent(action.company) +
      "&conversation=" +
      encodeURIComponent(action.conversation)
    );
  } catch {
    return "";
  }
}

export function WorkspaceWebAction(props: Destination & { label: string }) {
  const [error, setError] = useState(false);
  const link = workspacePage(client.endpoint, props);
  if (!link) return null;
  async function open() {
    setError(false);
    try {
      const { Linking } = await import("react-native");
      if (link === workspacePage(client.endpoint, props)) await Linking.openURL(link);
    } catch {
      setError(true);
    }
  }
  return (
    <>
      <Text
        accessibilityRole="link"
        style={{ color: colors.focus, paddingVertical: 12, textDecorationLine: "underline" }}
        onPress={() => void open()}
      >
        {props.label}
      </Text>
      {error && (
        <Text accessibilityRole="alert" selectable>
          Open this address in your browser and sign in to the same workspace. {link}
        </Text>
      )}
    </>
  );
}
