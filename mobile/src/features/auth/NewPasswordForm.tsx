// The password fields of FirstPassword and NewPassword, as ChangePassword draws them. The values stay in the hook of the
// page (useChangePassword, useNewPassword): never in keptForms.
import { useEffect, useRef } from "react";
import type { TextInputInstance } from "react-native";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { passwordRequirement, type PasswordErrors } from "./passwordRules";

export type NewPasswordFormProps = {
  name: string; // start of the test IDs: "first-password" gives "first-password-new"
  form: {
    password: string;
    setPassword: (value: string) => void;
    repeat: string;
    setRepeat: (value: string) => void;
    busy: boolean;
    errors: PasswordErrors;
  };
  current?: { label: string; value: string; onChange: (value: string) => void }; // the password of now, as first field
  onSubmit: () => void;
};

export function NewPasswordForm({ name, form, current, onSubmit }: NewPasswordFormProps) {
  const { busy, errors } = form;
  const now = useRef<TextInputInstance>(null);
  const password = useRef<TextInputInstance>(null);
  const repeat = useRef<TextInputInstance>(null);

  useEffect(() => {
    const first = errors.current ? now : errors.password ? password : errors.repeat ? repeat : null;
    first?.current?.focus();
  }, [errors]);

  return (
    <>
      {current ? (
        <Field
          tight
          ref={now}
          testID={`${name}-current`}
          label={current.label}
          required
          icon={icons.lock}
          error={errors.current}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          value={current.value}
          onChangeText={current.onChange}
          editable={!busy}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => password.current?.focus()}
        />
      ) : null}
      <Field
        tight
        ref={password}
        testID={`${name}-new`}
        label="New password"
        required
        help={passwordRequirement}
        icon={icons.lock}
        error={errors.password}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        passwordRules="minlength: 8;"
        value={form.password}
        onChangeText={form.setPassword}
        editable={!busy}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => repeat.current?.focus()}
      />
      <Field
        tight
        ref={repeat}
        testID={`${name}-repeat`}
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
        onSubmitEditing={onSubmit}
      />
    </>
  );
}
