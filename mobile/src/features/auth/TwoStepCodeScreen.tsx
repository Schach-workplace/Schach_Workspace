// No drawing: follows SignIn
import { useEffect, useRef } from "react";
import { StatusBar } from "expo-status-bar";
import { Keyboard, StyleSheet, Text, View, useWindowDimensions, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { Notice } from "../../ui/Notice";
import { Screen } from "../../ui/Screen";
import { TextButton } from "../../ui/TextButton";
import { icons } from "../../ui/icons";
import { color, radius, size, space, text } from "../../ui/theme";
import { openingLayout } from "../shell/opening/timeline";
import { NoInternetSheet } from "./NoInternetSheet";
import { Logo } from "./SignInScreen";
import type { SignIn } from "./useSignIn";

export type TwoStepCodeScreenProps = {
  form: SignIn;
  error?: string; // of the workspace
};

/** The second step of the sign-in. The password and the code stay in useSignIn, which clears them on the way back. */
export function TwoStepCodeScreen({ form, error = "" }: TwoStepCodeScreenProps) {
  const { width, height } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const field = useRef<TextInputInstance>(null);
  const { busy, code, fieldErrors, noInternet } = form;
  const formError = form.formError || error;
  const recovery = form.verification === "recovery";

  useEffect(() => {
    if (fieldErrors.code) field.current?.focus();
  }, [fieldErrors]);

  function send() {
    // The answer stands around the button, where the keyboard would cover it
    if (form.codeReady) Keyboard.dismiss();
    void form.submit();
  }
  const go = (open: () => void) => () => {
    if (!busy) open();
  };

  return (
    <Screen testID="two-step-code" contentStyle={styles.page}>
      <StatusBar style="light" />
      <View style={[styles.main, { paddingTop: openingLayout({ width, height, top }).logo.y }]}>
        <Logo />
        <Text accessibilityRole="header" style={styles.title}>
          Enter your code
        </Text>
        <Text style={styles.lead}>
          {recovery ? "Type one of your recovery codes. Each works once." : "Open your authenticator app and type the 6 digits."}
        </Text>
        <View style={styles.fields}>
          <Field
            key={recovery ? "recovery" : "code"}
            tight
            ref={field}
            testID="two-step-code-field"
            label={recovery ? "Recovery code" : "Code"}
            onDark
            icon={icons.security}
            error={fieldErrors.code}
            value={code}
            onChangeText={form.setCode}
            editable={!busy}
            autoComplete={recovery ? "off" : "one-time-code"}
            textContentType={recovery ? "none" : "oneTimeCode"}
            importantForAutofill={recovery ? "no" : "auto"}
            keyboardType={recovery ? "default" : "number-pad"}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            returnKeyType="go"
            onSubmitEditing={send}
          />
          {formError ? <Notice kind="red" text={formError} /> : null}
          {noInternet ? (
            <NoInternetSheet onRetry={send} onClose={form.closeNoInternet} style={styles.card} />
          ) : null}
        </View>
        <Button
          testID="two-step-code-submit"
          label="Sign in"
          kind="primary"
          icon={icons.next}
          iconAfter
          busy={busy}
          busyLabel="Signing in…"
          onPress={send}
          style={styles.button}
        />
        <View style={styles.links}>
          <TextButton
            onDark
            label={recovery ? "Use the 6 digits" : "Use a recovery code"}
            onPress={go(() => form.changeVerification(recovery ? "authenticator" : "recovery"))}
          />
          <TextButton onDark label="Back" spokenLabel="Back to Sign in" onPress={go(form.back)} />
        </View>
      </View>
    </Screen>
  );
}

// The same places as on Sign in
const styles = StyleSheet.create({
  page: { backgroundColor: color.bar },
  main: { flexGrow: 1, paddingHorizontal: space.block, paddingBottom: space.xxl },
  title: { ...text.signInTitle, color: color.onBar, textAlign: "center", marginBottom: space.snug },
  lead: { ...text.body, color: color.onBarSub, textAlign: "center", marginBottom: space.block + space.xxs },
  fields: { gap: space.lg + space.xxs },
  button: {
    alignSelf: "stretch",
    minHeight: size.button + space.xs,
    borderRadius: radius.pill,
    marginTop: space.xxl,
  },
  card: { marginHorizontal: -space.md },
  links: { marginTop: space.xl, alignItems: "center", gap: space.xs },
});
