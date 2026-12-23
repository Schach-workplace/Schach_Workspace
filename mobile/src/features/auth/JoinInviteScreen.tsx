import { useEffect, useRef, useState } from "react";
import { StatusBar } from "expo-status-bar";
import { Keyboard, StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { FactRow } from "../../ui/FactRow";
import { Field } from "../../ui/Field";
import { IconBox } from "../../ui/IconBox";
import { Notice } from "../../ui/Notice";
import { Screen } from "../../ui/Screen";
import { icons } from "../../ui/icons";
import { color, space, text } from "../../ui/theme";
import { NoInternetSheet } from "./NoInternetSheet";
import { passwordRequirement } from "./passwordRules";
import { maxNameLength, useJoinInvitation } from "./useJoinInvitation";

export type JoinInviteScreenProps = {
  server: string;
  initialLink?: string; // from an email that opened the app
  signIn: (email: string, password: string) => Promise<void>;
  onSignIn: (email?: string, created?: boolean) => void;
  onBack: () => void;
};

export function JoinInviteScreen({ server, initialLink, signIn, onSignIn, onBack }: JoinInviteScreenProps) {
  const form = useJoinInvitation({ server, initialLink, signIn, onSignIn, newPage: true });
  const { accountExists, busy, card, errors, fixedName, formError, noInternet } = form;
  const link = useRef<TextInputInstance>(null);
  const name = useRef<TextInputInstance>(null);
  const password = useRef<TextInputInstance>(null);
  // The link of an email is checked at once. Until that starts, the page already says so
  const [asked, setAsked] = useState(!initialLink);
  if (!asked && (busy || errors.link || formError || noInternet)) setAsked(true);
  const checking = !card && (busy || !asked);
  const joining = busy && !!card;

  useEffect(() => {
    if (checking) Keyboard.dismiss(); // a pasted link is checked by itself and its field goes away
  }, [checking]);
  useEffect(() => {
    const first = errors.link ? link : errors.name ? name : errors.password ? password : null;
    first?.current?.focus();
  }, [errors]);

  function send() {
    // An empty field takes the cursor, so the keyboard stays for it
    if (!card || ((fixedName || form.name.trim()) && form.password)) Keyboard.dismiss();
    void form.submit();
  }

  return (
    <Screen
      testID="join-invitation"
      title="Join with an invitation"
      topBar={{ onBack: () => { if (!joining) onBack(); }, backLabel: "Back to Sign in" }}
      contentStyle={styles.content}
      strip={
        <>
          {formError || noInternet ? (
            <View style={styles.answer}>
              {formError ? <Notice kind="red" text={formError} /> : null}
              {noInternet ? (
                <NoInternetSheet
                  detail={card ? "You need it to join." : "You need it to check the link."}
                  onRetry={send}
                  onClose={form.closeNoInternet}
                />
              ) : null}
            </View>
          ) : null}
          <ActionStrip>
            <Button
              testID="join-submit"
              label={accountExists ? "Sign in" : card ? `Join ${card.companyName}` : "Join"}
              kind="primary"
              icon={icons.next}
              iconAfter
              busy={busy}
              busyLabel={card ? "Joining…" : "Checking the link…"}
              onPress={send}
            />
          </ActionStrip>
        </>
      }
    >
      <StatusBar style="light" />
      {card ? (
        <CompanyCard {...card} />
      ) : checking ? (
        // A link is as good as a password, so it does not stay on the screen while it is checked
        <Notice icon={icons.guestLink} text="Checking your invitation…" />
      ) : (
        <>
          <Text style={styles.lead}>Open the link in your email, or paste it here.</Text>
          <Field
            tight
            ref={link}
            testID="join-link"
            label="Invitation link"
            required
            icon={icons.guestLink}
            error={errors.link}
            value={form.link}
            onChangeText={form.setLink}
            autoComplete="off"
            textContentType="none"
            importantForAutofill="no"
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            returnKeyType="go"
            onSubmitEditing={send}
          />
        </>
      )}
      {accountExists ? (
        <Text style={styles.lead}>You already have an account. Sign in to answer.</Text>
      ) : (
        <>
          {fixedName ? (
            <View accessible accessibilityLabel={`Your name, ${fixedName}, Set by your company.`} style={styles.fixed}>
              <Text style={styles.fixedLabel}>Your name</Text>
              <Text style={styles.fixedName}>{fixedName}</Text>
              <Text style={styles.quiet}>Set by your company.</Text>
            </View>
          ) : (
            <Field
              tight
              ref={name}
              testID="join-name"
              label="Your name"
              required
              icon={icons.person}
              error={errors.name}
              value={form.name}
              onChangeText={form.setName}
              editable={!joining}
              maxLength={maxNameLength}
              autoComplete="name"
              textContentType="name"
              autoCapitalize="words"
              autoCorrect={false}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => password.current?.focus()}
            />
          )}
          <Field
            tight
            ref={password}
            testID="join-password"
            label="Choose a password"
            required
            help={passwordRequirement}
            icon={icons.lock}
            error={errors.password}
            value={form.password}
            onChangeText={form.setPassword}
            editable={!joining}
            secureTextEntry
            autoComplete="new-password"
            textContentType="newPassword"
            passwordRules="minlength: 8;"
            returnKeyType="go"
            onSubmitEditing={send}
          />
        </>
      )}
    </Screen>
  );
}

type CompanyCardProps = { companyName: string; invitedBy: string; email: string; role: string };

// What the person joins, before anything is typed
function CompanyCard({ companyName, invitedBy, email, role }: CompanyCardProps) {
  return (
    <Card flush testID="join-company">
      <View style={styles.company}>
        <IconBox icon={icons.place} />
        <View style={styles.companyWords}>
          <Text accessibilityRole="header" style={styles.companyName}>
            {companyName}
          </Text>
          {invitedBy ? <Text style={styles.quiet}>{`Invited by ${invitedBy}`}</Text> : null}
        </View>
      </View>
      <FactRow icon={icons.email} label="Email" value={email} />
      <FactRow icon={icons.account} label="Role" value={role} />
    </Card>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingVertical: space.xl, gap: space.xl },
  lead: { ...text.lead, color: color.ink },
  answer: { paddingHorizontal: space.md, paddingVertical: space.md, gap: space.md },
  company: { padding: space.lg, flexDirection: "row", alignItems: "center", gap: space.md },
  companyWords: { flex: 1, minWidth: 0 },
  companyName: { ...text.cardTitle, color: color.ink },
  quiet: { ...text.meta, color: color.sub },
  fixed: { gap: space.xs },
  fixedLabel: { ...text.label, color: color.ink },
  fixedName: { ...text.value, color: color.ink },
});
