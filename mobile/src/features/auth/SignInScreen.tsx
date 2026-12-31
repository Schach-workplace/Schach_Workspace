import { useEffect, useRef } from "react";
import { StatusBar } from "expo-status-bar";
import {
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type TextInputInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, usePressOnce } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { useMessageSpace } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { Screen } from "../../ui/Screen";
import { TextButton } from "../../ui/TextButton";
import { icons, type AppIcon } from "../../ui/icons";
import { color, radius, size, space, stroke, text } from "../../ui/theme";
import { BothLogos } from "../look/CompanyMark";
import { useTextSize } from "../../ui/useMotion";
import { DESIGN, openingLayout } from "../shell/opening/timeline";
import { NoInternetSheet } from "./NoInternetSheet";
import type { SignIn } from "./useSignIn";

export type SignInScreenProps = {
  form: SignIn;
  error?: string; // of the workspace, for example when the last session could not be checked
};

// On a lower screen a card under the button would be cut off, so it stands above the button there
const ROOM_FOR_CARD = 720;
// The card "Check your email" stands 20 under the button: at 592 in the design, status bar included
const UNDER_BUTTON = 592 - DESIGN.top;

export function SignInScreen({ form, error = "" }: SignInScreenProps) {
  const { width, height } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const { large } = useTextSize();
  const email = useRef<TextInputInstance>(null);
  const password = useRef<TextInputInstance>(null);
  const server = useRef<TextInputInstance>(null);

  const { busy, fieldErrors, reason, reasonText, linkProblem, noInternet } = form;
  const formError = form.formError || error;
  const roomUnderButton = !large && height >= ROOM_FOR_CARD;
  const asDrawn = roomUnderButton && !reasonText && !linkProblem && !formError;
  useMessageSpace({ top: asDrawn ? UNDER_BUTTON : space.sm, bottom: 0 });

  useEffect(() => {
    const first = fieldErrors.email ? email : fieldErrors.password ? password : fieldErrors.server ? server : null;
    first?.current?.focus();
  }, [fieldErrors]);

  function send() {
    // The answer stands around the button, where the keyboard would cover it
    if (form.email.trim() && form.password) Keyboard.dismiss();
    void form.submit();
  }
  const go = (open: () => void) => () => {
    if (!busy) open();
  };

  const noInternetCard = noInternet ? (
    <NoInternetSheet
      onRetry={send}
      onClose={form.closeNoInternet}
      style={roomUnderButton ? styles.cardUnder : styles.cardAbove}
    />
  ) : null;
  const forTesters = form.staging || form.showServerField || form.canChangeServer;
  return (
    <Screen testID="sign-in" contentStyle={styles.page}>
      <StatusBar style="light" />
      <View
        style={[
          styles.main,
          {
            paddingTop: openingLayout({ width, height, top }).logo.y,
            paddingBottom: Math.max(AT_THE_END - bottom, 0), // Screen adds the space of the home bar
          },
          // The parts for testers start below the first view, so that the page looks as it does for everyone
          forTesters && { minHeight: height - bottom },
        ]}
      >
        <Logo />
        <Text accessibilityRole="header" accessibilityLabel="Sign in to Workplace" style={styles.title}>
          Sign in
        </Text>
        <Text style={styles.lead}>Use your work email or employee ID.</Text>
        <View style={styles.fields}>
          {reasonText ? <Notice kind={reason === "account_ready" ? "green" : "grey"} text={reasonText} /> : null}
          {linkProblem ? <Notice kind="red" text={linkProblem} /> : null}
          <Field
            tight
            ref={email}
            testID="sign-in-email"
            label="Email or employee ID"
            onDark
            icon={icons.person}
            error={fieldErrors.email}
            value={form.email}
            onChangeText={form.setEmail}
            editable={!busy}
            autoComplete="username"
            textContentType="username"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => password.current?.focus()}
          />
          <Field
            tight
            ref={password}
            testID="sign-in-password"
            label="Password"
            onDark
            icon={icons.lock}
            error={fieldErrors.password}
            value={form.password}
            onChangeText={form.setPassword}
            editable={!busy}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={send}
          />
          {formError ? <Notice kind="red" text={formError} /> : null}
          {roomUnderButton ? null : noInternetCard}
        </View>
        <Button
          testID="sign-in-submit"
          label="Sign in"
          kind="primary"
          icon={icons.next}
          iconAfter
          busy={busy}
          busyLabel="Signing in…"
          onPress={send}
          style={styles.button}
        />
        {roomUnderButton ? noInternetCard : null}
        <View style={styles.links}>
          {form.canResetPassword ? (
            <PageLink icon={icons.password} label="Forgot password?" onPress={go(form.openForgot)} />
          ) : null}
          {form.canJoin ? (
            <PageLink icon={icons.email} label="Use an invitation link" onPress={go(form.openJoin)} />
          ) : null}
        </View>
      </View>
      {forTesters ? (
        <View style={styles.testers}>
          {form.staging ? (
            <Text style={styles.testersNote}>{`Staging · ${form.server} · Use fictional accounts only.`}</Text>
          ) : null}
          {form.showServerField ? (
            <Field
              tight
              ref={server}
              testID="sign-in-server"
              label="Company server"
              onDark
              icon={icons.internet}
              error={fieldErrors.server}
              value={form.endpoint}
              onChangeText={form.setEndpoint}
              editable={!busy}
              placeholder="https://workspace.example.in"
              autoComplete="off"
              textContentType="none"
              importantForAutofill="no"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
          ) : null}
          {form.canChangeServer ? (
            <TextButton label="Use a different server" onDark onPress={go(form.changeServer)} />
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}

// Larger than TextButton: 17 with an icon of 22 in a row of 52
function PageLink({ icon: Icon, label, onPress }: { icon: AppIcon; label: string; onPress: () => void }) {
  const press = usePressOnce(onPress);
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
    >
      <Icon size={size.fieldIcon} color={color.onBar} strokeWidth={stroke.icon} />
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

// Sign in belongs to both companies: nobody is known yet. The opening ends with the same logos. Also on TwoStepCode
export function Logo() {
  return (
    <View style={styles.logo}>
      <BothLogos />
    </View>
  );
}

const AT_THE_END = space.xxl + space.xs; // 32 under the last link
const styles = StyleSheet.create({
  page: { backgroundColor: color.bar },
  main: { flexGrow: 1, paddingHorizontal: space.block },
  logo: { marginBottom: space.xxl + space.lg },
  title: { ...text.signInTitle, color: color.onBar, textAlign: "center", marginBottom: space.snug },
  lead: { ...text.body, color: color.onBarSub, textAlign: "center", marginBottom: space.block + space.xxs },
  fields: { gap: space.lg + space.xxs },
  // The only button over the full width: 50 high in the design, with round ends
  button: {
    alignSelf: "stretch",
    minHeight: size.button + space.xs,
    borderRadius: radius.pill,
    marginTop: space.xxl,
  },
  links: { marginTop: "auto", paddingTop: space.xl, gap: space.xs },
  link: {
    minHeight: size.floating,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.near,
  },
  linkText: { ...text.rowTitle, color: color.onBar, textDecorationLine: "underline", flexShrink: 1 },
  pressed: { opacity: 0.6 },
  // 12 from the edges of the screen and 18 under the button. It takes no room from the links
  cardUnder: { marginHorizontal: -space.md, marginTop: space.lg + space.xxs, marginBottom: -space.block },
  cardAbove: { marginHorizontal: -space.md },
  testers: { paddingHorizontal: space.block, paddingVertical: space.xl, gap: space.md },
  testersNote: { ...text.meta, color: color.onBarSub },
});
