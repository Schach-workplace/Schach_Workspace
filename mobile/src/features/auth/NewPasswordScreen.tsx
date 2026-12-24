// No drawing: follows ChangePassword and Forgot
import { useEffect, useRef } from "react";
import { StatusBar } from "expo-status-bar";
import { Keyboard, StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { Notice } from "../../ui/Notice";
import { Screen } from "../../ui/Screen";
import { icons } from "../../ui/icons";
import { color, space, text } from "../../ui/theme";
import { NewPasswordForm } from "./NewPasswordForm";
import { NoInternetSheet } from "./NoInternetSheet";
import { useNewPassword } from "./usePasswordReset";

export type NewPasswordScreenProps = {
  server: string;
  initialLink?: string; // from an email that opened the app. It is as good as a password, so it is not shown
  onSignIn: () => void;
};

export function NewPasswordScreen({ server, initialLink, onSignIn }: NewPasswordScreenProps) {
  const form = useNewPassword({ server, initialLink, newPage: true });
  const { busy, done, errors, formError, noInternet } = form;
  const link = useRef<TextInputInstance>(null);

  useEffect(() => {
    // The fields of the password take the cursor themselves, but the link stands above them
    if (errors.link) link.current?.focus();
  }, [errors]);

  function send() {
    if (form.password && form.repeat) Keyboard.dismiss();
    void form.submit();
  }
  const back = () => {
    if (!busy) onSignIn();
  };

  return (
    <Screen
      testID="new-password"
      title="Choose a new password"
      topBar={{ onBack: back, backLabel: "Back to Sign in" }}
      contentStyle={styles.content}
      strip={
        <>
          {formError || noInternet ? (
            <View style={styles.answer}>
              {formError ? <Notice kind="red" text={formError} /> : null}
              {noInternet ? (
                <NoInternetSheet
                  detail="You need it to save the password."
                  onRetry={send}
                  onClose={form.closeNoInternet}
                />
              ) : null}
            </View>
          ) : null}
          <ActionStrip>
            {done ? (
              <Button
                key="sign-in"
                testID="new-password-sign-in"
                label="Sign in"
                kind="primary"
                icon={icons.next}
                iconAfter
                onPress={onSignIn}
              />
            ) : (
              <Button
                key="save"
                testID="new-password-submit"
                label="Save password"
                kind="primary"
                icon={icons.check}
                busy={busy}
                busyLabel="Saving…"
                onPress={send}
              />
            )}
          </ActionStrip>
        </>
      }
    >
      <StatusBar style="light" />
      {done ? (
        <Notice kind="green" text="Password changed. Sign in with your new password." />
      ) : (
        <>
          <Text style={styles.lead}>You will be signed out on every device.</Text>
          {form.showLinkField ? (
            <Field
              tight
              ref={link}
              testID="new-password-link"
              label="Reset link"
              required
              help="Paste the whole link from the email."
              icon={icons.guestLink}
              error={errors.link}
              value={form.link}
              onChangeText={form.setLink}
              editable={!busy}
              autoComplete="off"
              textContentType="none"
              importantForAutofill="no"
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
            />
          ) : null}
          <NewPasswordForm name="new-password" form={form} onSubmit={send} />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingVertical: space.fields, gap: space.xl },
  lead: { ...text.lead, color: color.ink },
  answer: { paddingHorizontal: space.md, paddingVertical: space.md, gap: space.md },
});
