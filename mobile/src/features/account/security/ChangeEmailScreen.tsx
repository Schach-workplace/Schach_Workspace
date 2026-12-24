// No drawing: follows ChangePassword
// M11-T03.3: a new sign-in email, with a code that is sent to it. The logic is in useChangeEmail.
import { router } from "expo-router";
import { useEffect, useRef } from "react";
import { StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { client } from "../../../client";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { emailTexts, useChangeEmail } from "../useChangeEmail";

const nothing = () => undefined;

export function ChangeEmailScreen() {
  const w = useWorkspace();
  // The password and the code end with this part, also in the background
  return <EmailPage key={[client.generation, w.session?.user.id, w.company, w.foreground, w.policyEpoch].join(":")} />;
}

function EmailPage() {
  const w = useWorkspace();
  const say = useMessage();
  const email = useRef<TextInputInstance>(null);
  const password = useRef<TextInputInstance>(null);
  const code = useRef<TextInputInstance>(null);

  const form = useChangeEmail({
    userId: w.session?.user.id,
    company: w.company,
    foreground: w.foreground,
    onChanged: async () => {
      // First the answer: reading the session again can close this part
      say({ kind: "done", title: "Email changed", detail: "Your other devices were signed out." });
      router.dismissTo({ pathname: "/account", params: { company: w.company } });
      await w.reloadSession();
      await w.refresh();
    },
  });
  const { busy, errors, formError, message, saved, status } = form;
  const waiting = status?.pendingEmail;
  const today = w.session?.user.email;
  const send = () => void form.submit();

  useEffect(() => {
    if (errors.email) email.current?.focus();
    else if (errors.password) password.current?.focus();
    else if (errors.code) code.current?.focus();
  }, [errors]);

  const canSend = !!status?.enabled && !saved && (!!waiting || status.mailAvailable);

  return (
    <PageFrame
      page="/account/email"
      title="Change email"
      testID="change-email"
      contentStyle={styles.content}
      // While it is sent the page stays, so that the person sees the answer
      onBack={busy ? nothing : undefined}
      strip={
        canSend ? (
          <>
            {formError ? (
              <View style={styles.answer}>
                <Notice kind="red" text={formError} />
              </View>
            ) : null}
            <ActionStrip>
              <Button
                testID="change-email-submit"
                kind="primary"
                label={waiting ? "Change email" : "Send code"}
                icon={waiting ? icons.check : icons.send}
                busy={busy}
                busyLabel={waiting ? "Changing…" : "Sending…"}
                onPress={send}
              />
            </ActionStrip>
          </>
        ) : undefined
      }
    >
      {!status ? (
        message ? (
          <ScreenState
            icon={icons.failed}
            title="We could not load this page"
            detail="Check your internet, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: form.readAgain }}
          />
        ) : (
          <Loading label="Loading your email" />
        )
      ) : saved ? (
        <Notice kind="green" text={`Your email is now ${saved}.`} />
      ) : !status.enabled ? (
        <ScreenState icon={icons.email} title="You cannot change your email" detail={emailTexts.switchedOff} />
      ) : waiting ? (
        <>
          <Text style={styles.lead}>{`We sent a code to ${waiting}. It works for 15 minutes.`}</Text>
          <Field
            key="code"
            tight
            ref={code}
            testID="change-email-code"
            label="6-digit code"
            required
            icon={icons.security}
            error={errors.code}
            value={form.code}
            onChangeText={form.setCode}
            editable={!busy}
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            keyboardType="number-pad"
            returnKeyType="go"
            onSubmitEditing={send}
          />
          <TextButton
            label="Use another email or send a new code"
            onPress={() => {
              if (!busy) form.startAgain();
            }}
            style={styles.link}
          />
        </>
      ) : (
        <>
          {today ? <Text style={styles.lead}>{`Your email today is ${today}.`}</Text> : null}
          {status.mailAvailable ? (
            <>
              <Field
                tight
                ref={email}
                testID="change-email-new"
                label="New email"
                required
                icon={icons.email}
                error={errors.email}
                value={form.email}
                onChangeText={form.setEmail}
                editable={!busy}
                autoComplete="email"
                textContentType="emailAddress"
                keyboardType="email-address"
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
                testID="change-email-password"
                label="Current password"
                required
                icon={icons.lock}
                error={errors.password}
                secureTextEntry
                autoComplete="current-password"
                textContentType="password"
                value={form.password}
                onChangeText={form.setPassword}
                editable={!busy}
                returnKeyType="go"
                onSubmitEditing={send}
              />
            </>
          ) : (
            <Notice text={emailTexts.noMail} />
          )}
        </>
      )}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingVertical: space.fields, gap: space.xl },
  answer: { paddingHorizontal: space.lg, paddingVertical: space.md },
  lead: { ...text.lead, color: color.ink },
  link: { alignSelf: "flex-start" },
});
