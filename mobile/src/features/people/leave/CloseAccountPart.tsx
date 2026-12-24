// No drawing: follows NewTask
// M11-T17.4 (G-PEOPLE-C26, D-PEOPLE-02): the platform admin closes the account in every company. Nobody else sees it.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { color, space, text } from "../../../ui/theme";
import { CLOSE_WORD, useCloseAccount } from "./useCloseAccount";

export type CloseAccountPartProps = {
  userId: string;
  name: string;
  mayGoOn: () => boolean; // false: the page said why nothing can be sent now
  onClosed: () => void;
};

export function CloseAccountPart({ userId, name, mayGoOn, onClosed }: CloseAccountPartProps) {
  const say = useMessage();
  const account = useCloseAccount(userId);
  const [asking, setAsking] = useState(false);
  const [tried, setTried] = useState(false);
  if (!account.allowed) return null;
  return (
    <View style={styles.part} testID="close-account">
      <Text accessibilityRole="header" style={styles.heading}>
        Close account in every company
      </Text>
      {account.done ? (
        <Notice kind="green" text={`The account of ${name} is closed in every company.`} />
      ) : (
        <>
          <Text style={styles.words}>
            {`${name} cannot sign in any more, in no company. Open work and group chats are not handed over: do that first.`}
          </Text>
          <Field
            label={`Type ${CLOSE_WORD}`}
            autoCapitalize="characters"
            autoCorrect={false}
            value={account.word}
            onChangeText={account.setWord}
            editable={!account.busy}
            error={tried && !account.matches ? `Write ${CLOSE_WORD} in capital letters.` : undefined}
            testID="close-account-word"
          />
          {account.error ? <Notice kind="red" text={account.error} /> : null}
          <Button
            label="Close account"
            kind="danger"
            icon={icons.lock}
            busy={account.busy}
            busyLabel="Closing…"
            testID="close-account-button"
            onPress={() => {
              if (account.matches) setAsking(true);
              else setTried(true);
            }}
          />
          <ConfirmSheet
            open={asking}
            title={`Close the account of ${name}?`}
            detail="The person is signed out everywhere and loses every company."
            confirmLabel="Close account"
            danger
            onConfirm={() => {
              setAsking(false);
              if (!mayGoOn()) return;
              void account.close(() => {
                say({ kind: "done", title: "Account closed", detail: name });
                onClosed();
              });
            }}
            onClose={() => setAsking(false)}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  part: { gap: space.md },
  heading: { ...text.section, color: color.ink },
  words: { ...text.body, color: color.ink },
});
