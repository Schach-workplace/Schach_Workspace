// No drawing: follows ChangePassword
// M11-T02: turn two-step sign-in on and off. The secret text lives in useTwoStep and ends with the page or in the back.
import { usePreventRemove } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Linking, StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { client } from "../../../client";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field } from "../../../ui/Field";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useTwoStep } from "./useTwoStep";

const nothing = () => undefined;

export function TwoStepScreen() {
  const w = useWorkspace();
  const scope = [client.generation, w.session?.user.id, w.company, w.foreground, w.policyEpoch].join(":");
  const two = useTwoStep({ userId: w.session?.user.id, scope, foreground: w.foreground });
  const { busy, errors, formError, status } = two;
  const say = useMessage();
  const [turningOff, setTurningOff] = useState(false);
  const [asking, setAsking] = useState(false);
  const [noApp, setNoApp] = useState(false);
  const [leaving, setLeaving] = useState<{ repeat: () => void } | null>(null);
  const password = useRef<TextInputInstance>(null);
  const code = useRef<TextInputInstance>(null);

  // The fields are cleared now, so an open question about them must not come back
  const [seen, setSeen] = useState(scope);
  if (seen !== scope) {
    setSeen(scope);
    setAsking(false);
    setLeaving(null);
    setNoApp(false);
  }

  const codesOpen = two.recoveryCodes.length > 0;
  const freePage = usePreventRemove(codesOpen, ({ repeat }) => setLeaving({ repeat }));

  const step = codesOpen
    ? "codes"
    : !status
      ? "reading"
      : !status.configured
        ? "missing"
        : status.enabled
          ? turningOff
            ? "turnOff"
            : "on"
          : two.settingUp
            ? "code"
            : "start";

  useEffect(() => {
    if (errors.password) password.current?.focus();
    else if (errors.code) code.current?.focus();
  }, [errors]);

  async function openApp() {
    try {
      await Linking.openURL(two.uri);
      setNoApp(false);
    } catch {
      setNoApp(true); // the error text can hold the key, so it is not shown
    }
  }
  async function turnOff() {
    const off = await two.turnOff();
    setAsking(false);
    if (!off) return;
    setTurningOff(false);
    say({ kind: "done", title: "Two-step sign-in is off", detail: "Your other devices were signed out." });
  }

  const passwordField = (
    <Field
      tight
      ref={password}
      testID="two-step-password"
      label="Current password"
      required
      icon={icons.lock}
      error={errors.password}
      secureTextEntry
      autoComplete="current-password"
      textContentType="password"
      value={two.password}
      onChangeText={two.setPassword}
      editable={!busy}
      returnKeyType={turningOff ? "next" : "go"}
      onSubmitEditing={() => {
        if (turningOff) code.current?.focus();
        else void two.setUp();
      }}
    />
  );
  const codeField = (
    <Field
      key={two.recovery ? "recovery" : "code"}
      tight
      ref={code}
      testID="two-step-code"
      label={two.recovery ? "Recovery code" : "6-digit code"}
      required
      icon={icons.security}
      error={errors.code}
      value={two.code}
      onChangeText={two.setCode}
      editable={!busy}
      autoComplete={two.recovery ? "off" : "one-time-code"}
      textContentType={two.recovery ? "none" : "oneTimeCode"}
      importantForAutofill={two.recovery ? "no" : "auto"}
      keyboardType={two.recovery ? "default" : "number-pad"}
      autoCapitalize="none"
      autoCorrect={false}
      spellCheck={false}
    />
  );

  const ask = () => {
    if (!busy && two.readyToTurnOff()) setAsking(true);
  };
  const main = {
    start: { label: "Set up", icon: icons.next, busyLabel: "Checking…", onPress: () => void two.setUp() },
    code: { label: "Turn on", icon: icons.check, busyLabel: "Turning on…", onPress: () => void two.confirm() },
    codes: {
      label: "I saved my codes",
      icon: icons.check,
      busyLabel: undefined,
      onPress: () => {
        two.codesSaved();
        say({ kind: "done", title: "Two-step sign-in is on", detail: "Your other devices were signed out." });
      },
    },
    turnOff: { label: "Turn off", icon: icons.close, busyLabel: "Turning off…", onPress: ask },
    on: null,
    missing: null,
    reading: null,
  }[step];

  return (
    <>
      <PageFrame
        page="/account/two-step"
        title="Two-step sign-in"
        testID="two-step"
        contentStyle={styles.content}
        // While it is sent the page stays, so that the person sees the answer
        onBack={
          busy
            ? nothing
            : step === "turnOff"
              ? () => {
                  two.startAgain();
                  setTurningOff(false);
                }
              : undefined
        }
        strip={
          main ? (
            <>
              {formError ? (
                <View style={styles.answer}>
                  <Notice kind="red" text={formError} />
                </View>
              ) : null}
              <ActionStrip>
                <Button
                  testID="two-step-submit"
                  kind="primary"
                  label={main.label}
                  icon={main.icon}
                  busy={busy}
                  busyLabel={main.busyLabel}
                  onPress={main.onPress}
                />
              </ActionStrip>
            </>
          ) : undefined
        }
      >
        {step === "reading" ? (
          two.loadError ? (
            <ScreenState
              icon={icons.failed}
              title="We could not load this page"
              detail="Check your internet, then try again."
              action={{ label: "Try again", icon: icons.retry, onPress: two.readAgain }}
            />
          ) : (
            <Loading label="Loading two-step sign-in" />
          )
        ) : null}

        {step === "missing" ? (
          <ScreenState
            icon={icons.security}
            title="Not available yet"
            detail="Two-step sign-in is not set up on your company server. Ask your company admin."
          />
        ) : null}

        {step === "start" ? (
          <>
            <Text style={styles.lead}>
              After your password, the app also asks for a code from an authenticator app on your phone.
            </Text>
            {passwordField}
          </>
        ) : null}

        {step === "code" ? (
          <>
            {two.secret ? (
              <>
                <Text style={styles.lead}>Add this key to your authenticator app. Then type the 6 digits it shows.</Text>
                {two.uri ? (
                  <Button label="Open my authenticator app" icon={icons.next} iconAfter onPress={() => void openApp()} />
                ) : null}
                {noApp ? (
                  <Notice kind="red" text="We could not open an authenticator app. Type the key into the app yourself." />
                ) : null}
                <Card>
                  <Text style={styles.quiet}>Key</Text>
                  <Text selectable testID="two-step-key" style={styles.secret}>
                    {two.secret}
                  </Text>
                </Card>
              </>
            ) : (
              <Notice
                icon={icons.hidden}
                text="The key is hidden now. If you added it to your authenticator app, type the 6 digits. If not, start again."
              />
            )}
            {codeField}
            <TextButton label="Start again" onPress={two.startAgain} style={styles.link} />
          </>
        ) : null}

        {step === "codes" ? (
          <>
            <Notice icon={icons.missing} text="Save these codes. You see them only once." />
            <Text style={styles.lead}>If you lose your phone, each code lets you sign in one time.</Text>
            <Card>
              <Text selectable testID="two-step-codes" style={styles.secret}>
                {two.recoveryCodes.join("\n")}
              </Text>
            </Card>
          </>
        ) : null}

        {step === "on" ? (
          <>
            <Card flush>
              <ListRow
                title="Two-step sign-in is on"
                second="A code from your authenticator app is needed to sign in."
                lead={<IconBox icon={icons.security} of="green" />}
              />
            </Card>
            {two.codesLost ? (
              <Notice
                icon={icons.missing}
                text="Your recovery codes are hidden now. If you did not save them, turn two-step sign-in off and on again to get new ones."
              />
            ) : null}
            <Button
              testID="two-step-turn-off"
              label="Turn off"
              icon={icons.close}
              onPress={() => {
                two.startAgain(); // clears an older error
                setTurningOff(true);
              }}
            />
          </>
        ) : null}

        {step === "turnOff" ? (
          <>
            <Text style={styles.lead}>
              Type your password and a code from your authenticator app. Look at the code first: when you leave this
              app, the password is cleared.
            </Text>
            {passwordField}
            {codeField}
            <TextButton
              label={two.recovery ? "Use the 6 digits" : "Use a recovery code"}
              onPress={() => {
                if (!busy) two.changeRecovery(!two.recovery);
              }}
              style={styles.link}
            />
          </>
        ) : null}
      </PageFrame>

      <ConfirmSheet
        open={asking && step === "turnOff"}
        title="Turn off two-step sign-in?"
        detail="Your password alone is then enough to sign in. Your other devices are signed out, and your recovery codes stop working."
        confirmLabel="Turn off"
        confirmIcon={icons.close}
        danger
        busy={busy}
        busyLabel="Turning off…"
        onConfirm={() => void turnOff()}
        onClose={() => setAsking(false)}
      />
      <ConfirmSheet
        open={!!leaving && codesOpen}
        title="Did you save your codes?"
        detail="You cannot see them again. Without them you cannot sign in when you lose your phone."
        cancelLabel="Stay"
        confirmLabel="Leave"
        confirmIcon={icons.next}
        danger
        onConfirm={() => {
          freePage();
          two.codesSaved();
          setLeaving(null);
          leaving?.repeat();
        }}
        onClose={() => setLeaving(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingVertical: space.fields, gap: space.xl },
  answer: { paddingHorizontal: space.lg, paddingVertical: space.md },
  lead: { ...text.lead, color: color.ink },
  quiet: { ...text.meta, color: color.sub },
  secret: { ...text.label, color: color.ink },
  link: { alignSelf: "flex-start" },
});
