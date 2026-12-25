import { StyleSheet, Text } from "react-native";
import { SEEN_BY_MAX_MEMBERS } from "../../../../../shared/communication/receipts";
import { Notice } from "../../../ui/Notice";
import { color, text } from "../../../ui/theme";

export type ReceiptNoteProps = { tooLarge: boolean }; // this chat has more people than the limit

// Who sees that I have read a message. It is a rule of the company, so there is nothing to choose
export function ReceiptNote({ tooLarge }: ReceiptNoteProps) {
  return (
    <>
      <Text style={styles.words}>
        {`Always on. People in private chats and in groups of up to ${SEEN_BY_MAX_MEMBERS} people can see when you have read their messages.`}
      </Text>
      {tooLarge ? <Notice text="This chat has more people, so nobody sees it here." /> : null}
    </>
  );
}

const styles = StyleSheet.create({ words: { ...text.longText, color: color.ink } });
