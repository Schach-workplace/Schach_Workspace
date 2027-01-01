// No drawing: follows ChangePassword, as FirstPasswordScreen does
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { client } from "../../client";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { Screen } from "../../ui/Screen";
import { TextButton } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";
import { SignOutSheet } from "../more/SignOutSheet";
import { notSentMessage } from "../shell/keepForm";
import { openLegalPage, type LegalPage } from "./legalPages";

const RULES = [
  "Be respectful. Insults, threats, hate and sexual content have no place here.",
  "Share only what you may share.",
  "You can report a message or a person, and block a person.",
];

export type TermsScreenProps = {
  version: string; // of the terms that the server has now
  onAccepted: () => Promise<void>; // reads the session again: then the app opens
};

/** Stands in the place of all pages until the person accepts the terms of use. Once, and again when they change. */
export function TermsScreen({ version, onAccepted }: TermsScreenProps) {
  const say = useMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [signingOut, setSigningOut] = useState(false);

  async function accept() {
    setBusy(true);
    setError("");
    try {
      await client.request("/auth/terms", "POST", { version });
      await onAccepted();
    } catch (failure) {
      const { title, detail } = notSentMessage(failure, { title: "It was not saved" });
      setError([title, detail].filter(Boolean).join(". "));
      // The terms changed meanwhile: the session knows the new ones
      if ((failure as { status?: unknown } | null)?.status === 409) void onAccepted().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }
  const open = (page: LegalPage) => async () => {
    if (!(await openLegalPage(page))) say({ kind: "failed", title: "The page did not open" });
  };

  return (
    <>
      <Screen
        testID="terms"
        title="Before you start"
        strip={
          <>
            {error ? (
              <View style={styles.answer}>
                <Notice kind="red" text={error} />
              </View>
            ) : null}
            <ActionStrip>
              <Button
                testID="terms-accept"
                label="Accept"
                spokenLabel="Accept the terms of use"
                kind="primary"
                icon={icons.check}
                busy={busy}
                busyLabel="Saving…"
                onPress={() => void accept()}
              />
            </ActionStrip>
          </>
        }
      >
        <StatusBar style="light" />
        <View style={styles.words}>
          <Text style={styles.lead}>Workspace has rules, so that everybody can work well together.</Text>
          {RULES.map((rule) => (
            <Text key={rule} style={styles.rule}>
              {rule}
            </Text>
          ))}
        </View>
        <ListRow
          first
          title="Terms of use"
          second="Opens the website"
          lead={<IconBox icon={icons.document} />}
          onPress={() => void open("terms")()}
          testID="terms-read"
        />
        <ListRow
          title="Privacy policy"
          second="Which data the app uses, and why"
          lead={<IconBox icon={icons.security} />}
          onPress={() => void open("privacy")()}
          testID="terms-privacy"
        />
        <View style={styles.words}>
          <Text style={styles.quiet}>With Accept you agree to the terms of use and have read the privacy policy.</Text>
          <TextButton
            testID="terms-sign-out"
            label="Sign out"
            onPress={() => {
              if (!busy) setSigningOut(true);
            }}
            style={styles.signOut}
          />
        </View>
      </Screen>
      <SignOutSheet open={signingOut} onClose={() => setSigningOut(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  words: { paddingHorizontal: space.lg, paddingVertical: space.fields, gap: space.md },
  lead: { ...text.lead, color: color.ink },
  rule: { ...text.body, color: color.ink },
  quiet: { ...text.note, color: color.sub },
  answer: { paddingHorizontal: space.lg, paddingVertical: space.md },
  signOut: { alignSelf: "flex-start" },
});
