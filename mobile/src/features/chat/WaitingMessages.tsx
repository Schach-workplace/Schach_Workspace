import { useState, useSyncExternalStore } from "react";
import { messagePreview } from "../../../../shared/communication/richText";
import { offlineStore } from "../../../../shared/communication/offline";
import { readDraft, subscribeDraft, type DraftScope } from "../../conversationDrafts";
import { icons } from "../../ui/icons";
import { MenuRow } from "../../ui/MenuRow";
import { Notice } from "../../ui/Notice";
import { Sheet } from "../../ui/Sheet";
import { useWaitingItems, type WaitingItem } from "../shell/useWaitingItems";
import { clockWords } from "./logic/chatTime";
import { Bubble, type BubbleState } from "./parts/Bubble";
import { MessageText } from "./parts/MessageText";

export type WaitingMessagesProps = {
  scope: DraftScope;
  box?: boolean; // false: the page has no message box, so nothing can go back into it
};

const stateOf = (item: WaitingItem): BubbleState =>
  item.failed ? "notSent" : item.words.startsWith("Sending") ? "sending" : "waiting";

// My messages that the server does not have yet, after the last message of the chat. A tap says why one
// waits and what can be done with it
export function WaitingMessages({ scope, box = true }: WaitingMessagesProps) {
  const { conversationId } = scope;
  const waiting = useWaitingItems(conversationId);
  const draft = useSyncExternalStore(subscribeDraft, () => readDraft(scope));
  const [chosen, setChosen] = useState("");
  const [asked, setAsked] = useState(""); // the message whose text should go back into the box
  const item = waiting.items.find(({ id }) => id === chosen);
  const written = new Map(offlineStore.items(conversationId).map((send) => [send.id, send.createdAt]));
  // Sent without an answer. The message box keeps it and tries the same message again
  const refused = draft.error && !draft.busy ? draft.pendingPayload : null;

  const act = (what: (id: string) => unknown) => () => {
    what(chosen);
    setChosen("");
  };
  return (
    <>
      {waiting.items.map((one) => (
        <Bubble
          key={one.id}
          own
          name="You"
          words={one.text}
          time={clockWords(written.get(one.id) ?? NaN)}
          state={stateOf(one)}
          onPress={() => setChosen(one.id)}
          hint="Shows what you can do with this message"
          testID="chat-waiting"
        >
          <MessageText body={one.text} own />
        </Bubble>
      ))}
      {refused ? (
        <Bubble
          own
          name="You"
          words={messagePreview(refused.body, { format: refused.format }, 1000)}
          time=""
          state="notSent"
          testID="chat-not-sent"
        >
          <MessageText body={refused.body} format={refused.format} own />
        </Bubble>
      ) : null}
      <Sheet open={!!item} title={item?.failed ? "Message not sent" : "This message is waiting"} onClose={() => setChosen("")}>
        {item ? (
          <Notice
            kind={item.failed ? "red" : "grey"}
            text={asked === item.id && waiting.problem ? waiting.problem : item.words}
          />
        ) : null}
        {item?.canRetry ? <MenuRow icon={icons.retry} label="Try again" onPress={act(waiting.retry)} /> : null}
        {box && item?.canEdit ? (
          <MenuRow
            icon={icons.edit}
            label="Edit"
            detail="Puts the text back into the message box"
            onPress={() => {
              // The sheet closes with the message. It stays and tells why when the message box is not empty
              setAsked(chosen);
              waiting.edit(chosen);
            }}
          />
        ) : null}
        {item ? <MenuRow icon={icons.share} label="Share the text" onPress={() => waiting.share(item.text)} /> : null}
        {item?.canCancel || item?.canDiscard ? (
          <MenuRow
            icon={icons.remove}
            label="Delete"
            detail="It will not be sent"
            danger
            onPress={act(item.canCancel ? waiting.cancel : waiting.discard)}
          />
        ) : null}
      </Sheet>
    </>
  );
}
