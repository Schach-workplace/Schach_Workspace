import { useEffect, useEffectEvent, useRef } from "react";
import { StatusBar } from "expo-status-bar";
import { Keyboard, StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { Screen } from "../../ui/Screen";
import { TextButton } from "../../ui/TextButton";
import { icons } from "../../ui/icons";
import { color, space, text } from "../../ui/theme";
import { NoInternetSheet } from "./NoInternetSheet";
import { useResetLink } from "./usePasswordReset";

export type ForgotScreenProps = {
  server: string;
  initialEmail?: string;
  onBack: () => void; // to Sign in, also after the link was asked for
  onHaveLink: () => void; // opens the page that takes a pasted link
};

export function ForgotScreen({ server, initialEmail, onBack, onHaveLink }: ForgotScreenProps) {
  const form = useResetLink({ server, initialEmail, newPage: true });
  const { busy, emailError, formError, noInternet, sent, sentText } = form;
  const say = useMessage();
  const email = useRef<TextInputInstance>(null);

  const finish = useEffectEvent(() => {
    // The same words for every address: nobody may test which emails have an account
    say({ kind: "done", title: "Check your email", detail: sentText });
    onBack();
  });
  useEffect(() => {
    if (sent) finish();
  }, [sent]);
  useEffect(() => {
    if (emailError) email.current?.focus();
  }, [emailError]);

  function send() {
    if (form.email.trim()) Keyboard.dismiss();
    void form.submit();
  }
  const go = (open: () => void) => () => {
    if (!busy) open();
  };

  return (
    <Screen
      testID="forgot-password"
      title="Forgot password"
      topBar={{ onBack: go(onBack), backLabel: "Back to Sign in" }}
      contentStyle={styles.content}
      strip={
        <>
          {formError || noInternet ? (
            <View style={styles.answer}>
              {formError ? <Notice kind="red" text={formError} /> : null}
              {noInternet ? (
                <NoInternetSheet
                  detail="You need it to send the link."
                  onRetry={send}
                  onClose={form.closeNoInternet}
                />
              ) : null}
            </View>
          ) : null}
          <ActionStrip>
            <Button
              testID="forgot-submit"
              label="Send the link"
              kind="primary"
              icon={icons.send}
              busy={busy}
              busyLabel="Sending…"
              onPress={send}
            />
          </ActionStrip>
        </>
      }
    >
      <StatusBar style="light" />
      <Text style={styles.lead}>Enter your work email. We will send a link to choose a new password.</Text>
      <Field
        tight
        ref={email}
        testID="forgot-email"
        label="Work email"
        required
        icon={icons.email}
        error={emailError}
        value={form.email}
        onChangeText={form.setEmail}
        editable={!busy}
        autoComplete="username"
        textContentType="username"
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        returnKeyType="send"
        onSubmitEditing={send}
      />
      <TextButton label="I have a link" onPress={go(onHaveLink)} style={styles.haveLink} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingVertical: space.xl, gap: space.xl },
  lead: { ...text.lead, color: color.ink },
  haveLink: { alignSelf: "flex-start" },
  answer: { paddingHorizontal: space.md, paddingVertical: space.md, gap: space.md },
});
