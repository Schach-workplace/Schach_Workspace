import { Box, Text } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { connectStyle } from "./ConnectPresentation";
import { pinLabel, reactionLabel } from "../../shared/communication/reactions";
import { useMessageReactions } from "./features/chat/logic/useMessageActions";

/**
 * Connect 2.0 T011 (C10): every supported reaction with selected state and
 * count, toggle-off, and pin/unpin, all read back from the server.
 * The logic is in features/chat/logic/useMessageActions.ts; this is only the old view.
 */
export default function MessageInteractions({
  root,
  message,
  canReact,
  canPin,
}: {
  /** `/companies/{cid}/conversations/{id}` */
  root: string;
  message: { id: string; revision: number };
  canReact: boolean;
  canPin: boolean;
}) {
  const { reactions, pinned, busy, react, togglePin, loadError, retryLoad, problem, announcement } =
    useMessageReactions(root, message);
  return (
    <Box>
      <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Reactions and pins</Text>
      {reactions && (
        <Box style={ui.row}>
          {reactions.map((reaction) => (
            <Action
              key={reaction.emoji}
              title={reaction.count > 0 ? `${reaction.emoji} ${reaction.count}` : reaction.emoji}
              accessibilityLabel={reactionLabel(reaction)}
              selected={reaction.reacted}
              disabled={!canReact || busy}
              onPress={() => void react(reaction)}
            />
          ))}
        </Box>
      )}
      {canPin && reactions && (
        <Action
          title={pinned ? "Unpin message" : "Pin message"}
          accessibilityLabel={pinLabel(pinned)}
          disabled={busy}
          onPress={() => void togglePin()}
        />
      )}
      {!!loadError && (
        <>
          <Text accessibilityRole="alert" style={ui.subtitle}>
            Reactions and pin state could not be loaded: {loadError}
          </Text>
          <Action title="Retry loading reactions" onPress={retryLoad} />
        </>
      )}
      {!!problem && (
        <Text accessibilityRole="alert" style={ui.subtitle}>
          {problem}
        </Text>
      )}
      <Text accessibilityLiveRegion="polite" style={ui.subtitle}>
        {announcement}
      </Text>
    </Box>
  );
}
