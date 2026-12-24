// No drawing: follows ChangePassword
import { useState } from "react";
import { StatusBar } from "expo-status-bar";
import { Keyboard, StyleSheet, Text, View } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { Notice } from "../../ui/Notice";
import { Screen } from "../../ui/Screen";
import { TextButton } from "../../ui/TextButton";
import { icons } from "../../ui/icons";
import { color, space, text } from "../../ui/theme";
import { SignOutSheet } from "../more/SignOutSheet";
import { NewPasswordForm } from "./NewPasswordForm";
import { useChangePassword } from "./passwordRules";

export type FirstPasswordScreenProps = {
  onSaved: () => Promise<void>; // reads the session again: then the app opens
};

/**
 * A person with a temporary password chooses an own one. The app layout shows this page in place of all others, so
 * there is no way back. When the password is saved and only the check fails, the button checks again.
 */
export function FirstPasswordScreen({ onSaved }: FirstPasswordScreenProps) {
  const form = useChangePassword(onSaved);
  const { busy, checkAgain, formError, unreachable } = form;
  const [signingOut, setSigningOut] = useState(false);

  function send() {
    if (form.current && form.password && form.repeat) Keyboard.dismiss();
    void form.submit();
  }

  return (
    <>
      <Screen
        testID="first-password"
        title="Choose your password"
        contentStyle={styles.content}
        strip={
          <>
            {formError ? (
              <View style={styles.answer}>
                <Notice
                  kind="red"
                  text={unreachable ? "We cannot reach Workplace. Check your internet, then try again." : formError}
                />
              </View>
            ) : null}
            <ActionStrip>
              <Button
                testID="first-password-submit"
                label={checkAgain ? "Check again" : "Save password"}
                kind="primary"
                icon={checkAgain ? icons.retry : icons.check}
                busy={busy}
                busyLabel={checkAgain ? "Checking…" : "Saving…"}
                onPress={send}
              />
            </ActionStrip>
          </>
        }
      >
        <StatusBar style="light" />
        {checkAgain ? (
          <Notice kind="green" text="Your new password is saved. The app must check your sign-in once more." />
        ) : (
          <>
            <Text style={styles.lead}>You signed in with a temporary password. Choose your own now.</Text>
            <NewPasswordForm
              name="first-password"
              form={form}
              current={{ label: "Temporary password", value: form.current, onChange: form.setCurrent }}
              onSubmit={send}
            />
          </>
        )}
        <TextButton
          testID="first-password-sign-out"
          label="Sign out"
          onPress={() => {
            if (!busy) setSigningOut(true);
          }}
          style={styles.signOut}
        />
      </Screen>
      <SignOutSheet open={signingOut} onClose={() => setSigningOut(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingVertical: space.fields, gap: space.xl },
  lead: { ...text.lead, color: color.ink },
  answer: { paddingHorizontal: space.lg, paddingVertical: space.md },
  signOut: { alignSelf: "flex-start" },
});
