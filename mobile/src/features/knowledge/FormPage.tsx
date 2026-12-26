// The frame of the form of a guide (M11-T29) and of a plan (M11-T30): strip, questions before leaving, and what the
// person can do when no answer came or when somebody else changed the thing.
import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons } from "../../ui/icons";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { TextButton } from "../../ui/TextButton";
import { space } from "../../ui/theme";
import { phoneOffline } from "../shell/connection";
import { PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";

export type FormPageControl = {
  typed: boolean;
  busy: boolean;
  unknown: boolean; // sent, but no answer came
  changed: boolean; // somebody saved a newer version
  problems: readonly { note: string; text: string }[];
  error: string;
  save: () => Promise<void>;
  goOn: () => void; // keeps the text, on top of the newest version
  discard: () => void; // back to the newest version
};

export type FormPageProps = {
  page: string; // the row in tabs.ts of the page that this form stands in
  id?: string;
  title: string;
  thing: "guide" | "plan";
  form: FormPageControl;
  note: string; // on the strip when nothing is missing
  saveLabel: string;
  testID: string;
  onTried: () => void; // Save was pressed with something missing: the fields say it too
  onClose: () => void;
  children: ReactNode;
};

const noteOf = (problems: FormPageControl["problems"]) =>
  problems.length > 1 ? `${problems.length} things are left` : problems[0]?.note;

export function FormPage({
  page, id, title, thing, form, note, saveLabel, testID, onTried, onClose, children,
}: FormPageProps) {
  const { strip } = useConnection();
  const say = useMessage();
  const [asking, setAsking] = useState<"leave" | "stop" | null>(null);
  const { typed, busy, changed, problems, error } = form;
  const unknown = form.unknown && !busy;

  function save() {
    if (busy) return;
    if (changed) {
      say({ kind: "info", title: `Somebody changed this ${thing}`, detail: "Choose above how you want to go on." });
      return;
    }
    if (problems.length) {
      onTried();
      say({ kind: "missing", title: noteOf(problems) ?? "", detail: problems[0].text });
      return;
    }
    if (phoneOffline(strip)) {
      say({ kind: "failed", title: "Not saved yet", detail: "Your text is kept. Try again when you have internet." });
      return;
    }
    void form.save();
  }

  function back() {
    if (busy) return;
    if (typed && !unknown) setAsking("leave");
    else onClose();
  }

  function dropAndClose() {
    form.discard();
    setAsking(null);
    onClose();
  }

  return (
    <PageFrame
      page={page}
      id={id}
      title={title}
      offlineTitle={`Writing a ${thing} needs internet`}
      onBack={back}
      contentStyle={styles.content}
      testID={testID}
      strip={
        <ActionStrip
          aboveTabs
          note={busy ? `Saving the ${thing}` : unknown ? "No answer yet" : (noteOf(problems) ?? note)}
          noteIcon={problems.length ? icons.record : icons.info}
        >
          <Button
            kind="primary"
            label={unknown ? "Try again" : saveLabel}
            icon={unknown ? icons.retry : icons.check}
            busy={busy}
            busyLabel="Saving…"
            testID={`${thing}-save`}
            onPress={save}
          />
        </ActionStrip>
      }
    >
      {unknown ? (
        <View style={styles.unknown}>
          <Notice
            kind="red"
            icon={icons.lock}
            text={`We do not know if the ${thing} was saved. The form is locked. Try again is safe: it never saves twice.`}
          />
          <TextButton label="Stop trying" testID={`${thing}-stop`} onPress={() => setAsking("stop")} />
        </View>
      ) : changed ? (
        <View style={styles.unknown}>
          <Notice
            kind="red"
            text={`Somebody changed this ${thing} after you began. Your text is kept. When you go on with it, it takes the place of theirs.`}
            action={{ label: "Go on with my text", onPress: form.goOn }}
          />
          <TextButton label="Take the newest version" onPress={form.discard} />
        </View>
      ) : error ? (
        <Notice kind="red" text={error} />
      ) : null}
      <View pointerEvents={busy || unknown ? "none" : "auto"} style={styles.fields}>
        {children}
      </View>

      <ConfirmSheet
        open={asking === "leave"}
        title="Leave this form?"
        detail="What you typed is not saved yet. It will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={dropAndClose}
        onClose={() => setAsking(null)}
      />
      <ConfirmSheet
        open={asking === "stop"}
        title="Stop trying?"
        detail={`The ${thing} may be saved already. Look for it before you write it again.`}
        confirmLabel="Stop trying"
        onConfirm={dropAndClose}
        onClose={() => setAsking(null)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.lg, paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.lg },
  fields: { gap: space.fields },
  unknown: { gap: space.snug, alignItems: "flex-start" },
});
