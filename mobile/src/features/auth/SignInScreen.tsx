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
import Svg, { Path, Rect } from "react-native-svg";
import { Button, usePressOnce } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { useMessageSpace } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { Screen } from "../../ui/Screen";
import { TextButton } from "../../ui/TextButton";
import { icons, type AppIcon } from "../../ui/icons";
import { color, radius, size, space, stroke, text } from "../../ui/theme";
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
        <Text accessibilityRole="header" accessibilityLabel="Sign in to Workspace" style={styles.title}>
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

// The skill's assets/brand/logo-on-charcoal.svg, the same drawing as in the opening. Also on TwoStepCode
export function Logo() {
  return (
    <View accessible accessibilityRole="image" accessibilityLabel="Schach Engineers" style={styles.logo}>
      <Svg width="100%" height="100%" viewBox="0 0 1500 435">
        <Path fill={color.orange} d="M3 187V150Q3 135 15 130C18 85 40 45 75 28L102 93L92 18C110 8 130 5 146 5C165 5 185 9 202 18L191 92L220 28C252 45 272 85 276 130Q290 135 290 150V187H238L232 194H62L55 187zM8 210H285C285 240 280 270 270 297L235 288L243 250H47L49 262L262 321C240 365 195 405 145 432C95 405 50 365 25 319L82 337L145 386L200 343L20 294C11 268 8 240 8 210z" />
        <Path fill={color.white} fillRule="evenodd" d="M738 27H775V109H862V27H900V217H862V142H775V217H738zM1310 27H1347V109H1430V27H1468V217H1430V142H1347V217H1310zM1001 27H1034L1115 217H1077L1059 181H973L955 217H917zM1016 75L985 148H1047z" />
        <Path fill="none" stroke={color.white} strokeWidth={37} d="M695 62A79.5 79.5 0 1 0 695 180M1268 62A79.5 79.5 0 1 0 1268 180M499 62C486 48 466 42 446 42C412 42 389 58 389 82C389 108 415 115 447 121C485 128 501 138 501 160C501 187 476 202 445 202C412 202 388 188 374 170" />
        <Rect x={355} y={253} width={1130} height={9.5} fill={color.white} />
        <Path fill={color.white} fillRule="evenodd" transform="scale(5)" d="M279.3 62.5L278.8 63.7L278.7 65.5L279.2 67L280.4 68.1L282.7 68.9L290.2 68.8L291 69.3L291.1 69.8L290.5 70.6L289.4 70.8L281 70.7L280 71.3L278.7 73.1L278.6 73.6L278.9 73.9L279.4 74L291.5 74L292.9 73.6L294.2 72.7L294.7 72.1L295.3 70.4L295.1 69L294.6 67.7L293.2 66.5L291.9 66L283.5 66L283 65.8L282.6 65.2L282.8 64.5L283.5 64L292.8 64L293.6 63.5L294 62.7L294.9 61.9L295 60.9L294.7 60.5L283.5 60.5L280.9 61.1zM249.6 60.9L249.4 63.3L249.9 64L250.5 64.1L261.1 64L261.8 64.3L262.5 65.2L262.5 65.8L261.7 66.8L261.1 67L250.4 67L249.7 67.3L249.5 67.6L249.4 73.3L249.8 73.9L250.2 74L252.5 74L253.1 73.9L253.6 73L253.6 71.3L254.1 70.7L254.8 70.5L258.4 70.5L259.3 70.7L262.1 73.8L262.7 74L266.5 74L267 73.7L266.9 73.2L265 71.2L264.2 70L264.4 69.4L266 68.2L266.6 67L267 65.8L266.6 63.9L265.9 62.5L265.4 62L264 61.1L261.5 60.5L250.3 60.5zM223.6 60.7L223.2 61.5L223.2 73.4L223.5 73.8L224.3 74L235.5 74L236.2 73.8L236.8 73.2L238 71.5L237.8 70.9L237.5 70.7L228.5 70.8L227.7 70.3L227.5 69.5L228 69L228.8 68.8L235.5 68.8L237.3 66.7L237.3 65.9L236.9 65.7L228.5 65.9L227.7 65.4L227.5 64.8L227.9 64.2L228.6 64L236.5 64L238.5 61.7L238.6 61.1L238.3 60.6L237.1 60.5L224.6 60.5zM212 60.8L211.6 60.5L209.3 60.5L197.8 60.5L197.5 60.7L197 61.5L197 73.4L197.2 73.7L197.8 74L209.5 74L210.3 73.6L211.7 71.6L211.7 71L211.4 70.7L202.5 70.8L201.8 70.5L201.4 70.1L201.3 69.4L201.8 69L202.5 68.8L208.7 68.9L209.5 68.7L211 67L211.2 66.5L211 65.9L210.7 65.7L202.4 65.9L201.9 65.7L201.4 65.2L201.3 64.7L201.6 64.2L202.4 64L209.5 64L210.1 63.9L210.7 63.5L212 61.5zM154.9 60.5L154.1 61L153.9 61.6L154 73.4L154.3 73.9L154.7 74L157.5 74L158.2 73.5L158.2 61.4L158 61L157.5 60.5zM126.3 63.9L125.3 66.4L125.3 68.5L126.3 70.8L128.5 73L129.8 73.6L131.5 74L141.5 74L142.2 73.6L142.4 73.2L142.2 70L142.3 66.6L141.8 66L134.6 66L133.5 66.2L132.3 68L132.3 68.6L132.6 68.9L136.3 68.8L137.5 69L137.8 69.4L137.7 70.2L137.4 70.5L136.5 70.8L132.4 70.6L130.6 69.7L129.9 68.8L129.6 68L129.6 66.7L130 65.7L131.5 64.4L132.6 64L140.2 64L140.9 63.5L142.4 61.4L142.4 60.7L142.2 60.5L132.7 60.5L130.5 60.9L129.3 61.3L127.9 62.2zM98.1 61L97.9 61.8L98 73.5L98.3 73.9L98.7 74L101.4 74L102 73.6L102 67.6L102.4 66.9L103.1 67L110 73.8L110.5 74L112.5 74.1L113.2 74L113.8 73.7L114 73L114 61.4L113.7 60.7L113.4 60.5L110.6 60.5L110.1 60.9L109.9 61.7L110 66.7L109.7 67.4L109.4 67.5L108.5 67L102.1 61L100.6 60.5L98.7 60.5zM72.1 60.7L71.7 61.4L71.6 73.1L71.8 73.6L72.5 74L84.4 74L84.9 73.8L86.5 71.6L86.5 71L86.1 70.7L77.1 70.8L76.5 70.6L76 70.2L75.9 69.5L76.3 69L76.8 68.8L83.7 68.9L84.3 68.7L85.8 66.8L85.8 66L85.5 65.8L76.8 65.9L76.1 65.5L76 64.7L76.5 64L84.7 64L85.6 63.2L86.8 61.7L86.8 60.9L86.4 60.5L72.7 60.5zM185.7 61L185.2 60.6L182.5 60.4L182 60.8L181.7 61.5L181.8 67.4L181.2 67.7L180.5 67.3L174 61L172.8 60.5L170.4 60.5L169.9 61.4L170 69.4L169.8 73.3L170 73.7L170.5 74L173.3 74L173.9 73.7L174 73.4L173.9 67.5L174.2 67L174.6 67L180.5 72.6L182 73.9L182.5 74L185.2 74L185.5 73.9L185.9 73.4L185.9 61.5z" />
      </Svg>
    </View>
  );
}

const AT_THE_END = space.xxl + space.xs; // 32 under the last link
const styles = StyleSheet.create({
  page: { backgroundColor: color.bar },
  main: { flexGrow: 1, paddingHorizontal: space.block },
  logo: { width: 270, height: 78, maxWidth: "100%", alignSelf: "center", marginBottom: space.xxl + space.lg },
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
