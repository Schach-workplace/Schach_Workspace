// No drawing: follows ChangePassword. The person deletes the own account. Google Play and the App Store ask for it.
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { client } from "../../client";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { color, space, text } from "../../ui/theme";
import { notSentMessage } from "../shell/keepForm";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";

export const deleteTexts = { noPassword: "Write your password.", wrong: "The password is not correct." };

const GOES = ["Your name, email and job title", "Your password and all sign-ins", "Your saved messages, settings and AI questions"];
const STAYS = "Tasks, expenses, files and messages belong to your company. They stay and show “Former member” in place of your name.";

export function DeleteAccountScreen() {
  const w = useWorkspace();
  return <DeletePage key={[client.generation, w.session?.user.id, w.foreground].join(":")} />;
}

function DeletePage() {
  const { session, signOut } = useWorkspace();
  const [password, setPassword] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState("");
  const [problem, setProblem] = useState("");
  const field = useRef<TextInputInstance>(null);
  useEffect(() => {
    if (wrong) field.current?.focus();
  }, [wrong]);

  function ask() {
    setProblem("");
    if (!password) return setWrong(deleteTexts.noPassword);
    setAsking(true);
  }
  async function remove() {
    setBusy(true);
    try {
      await client.request("/auth/account/delete", "POST", { password, expectedUserId: session?.user.id });
    } catch (failure) {
      setBusy(false);
      setAsking(false);
      if ((failure as { code?: unknown } | null)?.code === "invalid_password") return setWrong(deleteTexts.wrong);
      const { title, detail } = notSentMessage(failure, { title: "Your account was not deleted" });
      setProblem([title, detail].filter(Boolean).join(". "));
      return;
    }
    // The server knows this person no more. Sign-out clears everything from the phone
    await signOut();
  }

  return (
    <PageFrame
      page="/account/delete"
      title="Delete my account"
      testID="delete-account"
      contentStyle={styles.content}
      strip={
        <>
          {problem ? (
            <View style={styles.answer}>
              <Notice kind="red" text={problem} />
            </View>
          ) : null}
          <ActionStrip>
            <Button
              label="Delete my account"
              kind="danger"
              icon={icons.remove}
              busy={busy}
              busyLabel="Deleting…"
              onPress={ask}
              testID="delete-account-ask"
            />
          </ActionStrip>
        </>
      }
    >
      <View style={styles.part}>
        <Text accessibilityRole="header" style={styles.title}>
          This is deleted
        </Text>
        {GOES.map((line) => (
          <Text key={line} style={styles.line}>
            {line}
          </Text>
        ))}
      </View>
      <View style={styles.part}>
        <Text accessibilityRole="header" style={styles.title}>
          This stays
        </Text>
        <Text style={styles.line}>{STAYS}</Text>
      </View>
      <Field
        ref={field}
        label="Password"
        required
        icon={icons.lock}
        help="So that nobody else can delete your account."
        error={wrong || undefined}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        value={password}
        onChangeText={(words) => {
          setPassword(words);
          setWrong("");
        }}
        editable={!busy}
        returnKeyType="done"
        testID="delete-account-password"
      />
      <ConfirmSheet
        open={asking}
        title="Delete your account?"
        detail={
          (session?.companies.length ?? 0) > 1
            ? "You lose the access to all your companies at once."
            : "You lose the access to your company at once."
        }
        final
        danger
        cancelLabel="Keep my account"
        confirmLabel="Delete"
        confirmIcon={icons.remove}
        busy={busy}
        busyLabel="Deleting…"
        onConfirm={() => void remove()}
        onClose={() => setAsking(false)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingVertical: space.fields, gap: space.xl },
  part: { gap: space.snug },
  title: { ...text.rowTitle, color: color.ink },
  line: { ...text.body, color: color.ink },
  answer: { paddingHorizontal: space.lg, paddingVertical: space.md },
});
