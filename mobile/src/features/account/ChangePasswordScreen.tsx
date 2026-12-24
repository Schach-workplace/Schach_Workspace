// M11-T03.2: Change password of a signed-in person, with the same logic as the first password (useChangePassword).
// The passwords are only in the state of the open page, never in keptForms: they end with it, also in the background.
import { router } from "expo-router";
import { useEffect, useEffectEvent, useRef } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";
import { client } from "../../client";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { space } from "../../ui/theme";
import { passwordRequirement, useChangePassword } from "../auth/passwordRules";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";

const nothing = () => undefined;

export function ChangePasswordScreen() {
  const w = useWorkspace();
  return (
    <PasswordPage
      key={[client.generation, w.session?.user.id, w.company, w.foreground, w.policyEpoch].join(":")}
      company={w.company}
    />
  );
}

function PasswordPage({ company }: { company: string }) {
  const form = useChangePassword();
  const { busy, done, errors, formError, unreachable, submit } = form;
  const say = useMessage();
  const current = useRef<TextInputInstance>(null);
  const password = useRef<TextInputInstance>(null);
  const repeat = useRef<TextInputInstance>(null);

  const finish = useEffectEvent(() => {
    say({ kind: "done", title: "Password changed", detail: "Your other devices were signed out." });
    router.dismissTo({ pathname: "/account", params: { company } });
  });
  useEffect(() => {
    if (done) finish();
  }, [done]);
  useEffect(() => {
    if (errors.current) current.current?.focus();
    else if (errors.password) password.current?.focus();
    else if (errors.repeat) repeat.current?.focus();
  }, [errors]);

  return (
    <PageFrame
      page="/account/password"
      title="Change password"
      subtitle="Your other devices will be signed out"
      testID="change-password"
      contentStyle={styles.content}
      // While it is sent the page stays, so that the person sees the answer
      onBack={busy ? nothing : undefined}
      strip={
        <>
          {formError ? (
            <View style={styles.answer}>
              <Notice
                kind="red"
                text={unreachable ? "We cannot reach Workplace. Check your internet, then try again." : formError}
                action={{
                  label: "Try again",
                  spokenLabel: "Try again. Change password",
                  onPress: () => void submit(),
                }}
              />
            </View>
          ) : null}
          <ActionStrip>
            <Button
              testID="change-password-submit"
              label="Change password"
              kind="primary"
              icon={icons.check}
              busy={busy}
              busyLabel="Changing…"
              onPress={() => void submit()}
            />
          </ActionStrip>
        </>
      }
    >
      <Field
        tight
        ref={current}
        testID="change-password-current"
        label="Current password"
        required
        icon={icons.lock}
        error={errors.current}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        value={form.current}
        onChangeText={form.setCurrent}
        editable={!busy}
        returnKeyType="next"
        onSubmitEditing={() => password.current?.focus()}
      />
      <Field
        tight
        ref={password}
        testID="change-password-new"
        label="New password"
        required
        icon={icons.lock}
        help={passwordRequirement}
        error={errors.password}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        value={form.password}
        onChangeText={form.setPassword}
        editable={!busy}
        returnKeyType="next"
        onSubmitEditing={() => repeat.current?.focus()}
      />
      <Field
        tight
        ref={repeat}
        testID="change-password-repeat"
        label="Repeat new password"
        required
        icon={icons.lock}
        error={errors.repeat}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        value={form.repeat}
        onChangeText={form.setRepeat}
        editable={!busy}
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingVertical: space.fields, gap: space.xl },
  answer: { paddingHorizontal: space.lg, paddingVertical: space.md },
});
