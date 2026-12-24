// No drawing: follows Approvals
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useMessage } from "../../../ui/Message";
import { space } from "../../../ui/theme";
import { splitSentence } from "../../shell/messages";
import { ChangeTextSheet } from "./ChangeTextSheet";
import { ChatRequestCard } from "./ChatRequestCard";
import type { ChatRequest, useChatRequests } from "./useChatRequests";

export type RequestCardsProps = {
  requests: ReturnType<typeof useChatRequests>;
  items: readonly ChatRequest[]; // of one message, or of the page
  me: string;
  names: Record<string, string>;
  mayAnswer: boolean;
  onShowMessage?: (messageId: string) => void;
};

// The cards of polls, questions, events and decisions: under their message, and on the page of the chat
export function RequestCards({ requests, items, me, names, mayAnswer, onShowMessage }: RequestCardsProps) {
  const say = useMessage();
  const [changing, setChanging] = useState<ChatRequest | null>(null);

  async function answer(item: ChatRequest, response: string): Promise<boolean> {
    const sent = await requests.respond(item, response);
    if (sent) say({ kind: "done", title: "Your answer is sent" });
    else
      say({
        kind: "failed",
        title: "Your answer was not sent",
        action: { label: "Try again", onPress: () => void answer(item, response) },
      });
    return sent;
  }

  if (!items.length && !changing) return null;
  return (
    <View style={styles.cards}>
      {items.map((item) => (
        <ChatRequestCard
          key={item.id}
          item={item}
          answers={requests.answers}
          me={me}
          nameOf={(id) => names[id] ?? "Company member"}
          mayAnswer={mayAnswer}
          onAnswer={(response) => answer(item, response)}
          onChangeText={item.createdBy === me && mayAnswer ? () => setChanging(item) : undefined}
          onShowMessage={onShowMessage && (() => onShowMessage(item.anchorMessageId))}
        />
      ))}
      {changing ? (
        <ChangeTextSheet
          key={changing.id}
          item={changing}
          onSave={async (next) => {
            if (!(await requests.revise(changing, next))) return false;
            setChanging(null);
            say({ kind: "done", ...splitSentence("The text is changed. Everybody is asked again.") });
            return true;
          }}
          onClose={() => setChanging(null)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ cards: { gap: space.md } });
