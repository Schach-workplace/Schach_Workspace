// No drawing: follows MeetingRecap
// M8-T14.3: the written text of one call. A line of a person who took the consent back is never shown.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  captionTime,
  type CaptionApi,
  type TranscriptLine,
  type TranscriptView,
} from "../../../../../shared/communication/callCaptions";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { LoadMore, useRowsInSteps } from "../../../ui/loadMore";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { Sheet } from "../../../ui/Sheet";
import { TextButton } from "../../../ui/TextButton";
import { border, color, space, text } from "../../../ui/theme";
import { failedState } from "./access";
import { useTranscript } from "./useTranscripts";

const MAX_LINE = 2000; // the server takes no more

export type TranscriptPageProps = {
  view: TranscriptView;
  title: string; // the place or the time of the call
  api: CaptionApi;
  version: number; // grows when a call of this chat changes
  onDeleted: () => void;
  onClose: () => void;
};

export function TranscriptPage({ view, title, api, version, onDeleted, onClose }: TranscriptPageProps) {
  const { data: lines, loading, problem, unavailable, retry, correct, remove } = useTranscript(api, view.id, version);
  const steps = useRowsInSteps(lines ?? []); // a long call has thousands of lines
  const say = useMessage();
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState("");

  const about = [
    "Written by the computer, it can be wrong.",
    view.complete ? "" : "The last words are still being written.",
    view.adminAccess ? "You read this as a company admin, and that is recorded." : "",
    view.gaps > 0 ? "Some speech could not be written down and is missing here." : "",
  ];
  async function deleteIt() {
    setDeleting(true);
    setFailed("");
    const wrong = await remove();
    setDeleting(false);
    if (wrong) return setFailed(wrong);
    setAsking(false);
    say({ kind: "done", title: "Transcript deleted" });
    onDeleted();
  }

  return (
    <Sheet open title={title} onClose={onClose}>
      {lines ? (
        <>
          <View style={styles.inset}>
            <Notice text={about.filter(Boolean).join(" ")} />
            {problem ? (
              <Notice
                kind="red"
                icon={problem.offline ? icons.offline : undefined}
                text={problem.offline ? "No internet. You see the text from before." : problem.words}
                action={{ label: "Try again", onPress: retry }}
              />
            ) : null}
          </View>
          {steps.rows.map((line) => (
            <Line key={line.segmentId} line={line} onCorrect={(words) => correct(line, words)} />
          ))}
          <LoadMore more={steps.more} load={steps.showMore} testID="transcript-more" />
          {lines.length === 0 ? <Text style={styles.nothing}>Nothing was written down in this call.</Text> : null}
        </>
      ) : loading ? (
        <Loading label="Loading the transcript" />
      ) : unavailable || !problem ? (
        <ScreenState
          icon={icons.notAllowed}
          title="You cannot read this"
          detail="It was deleted, or your access has ended."
        />
      ) : (
        <ScreenState {...failedState("Transcripts", problem, retry)} />
      )}
      {view.canDelete && lines ? (
        <MenuRow
          danger
          icon={icons.remove}
          label="Delete for everyone"
          detail="Nobody can read this transcript any more"
          onPress={() => {
            setFailed("");
            setAsking(true);
          }}
          testID="transcript-delete"
        />
      ) : null}
      <ConfirmSheet
        open={asking}
        title="Delete this transcript?"
        detail="The whole text of this call is deleted for everyone."
        confirmLabel="Delete transcript"
        confirmIcon={icons.remove}
        danger
        final
        busy={deleting}
        busyLabel="Deleting…"
        error={failed || undefined}
        onConfirm={() => void deleteIt()}
        onClose={() => setAsking(false)}
      />
    </Sheet>
  );
}

function Line({ line, onCorrect }: { line: TranscriptLine; onCorrect: (words: string) => Promise<string> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [wrong, setWrong] = useState("");
  const time = captionTime(line.startMs);
  const withheld = line.consentState === "withdrawn";

  async function save() {
    if (saving || draft === null) return;
    if (!draft.trim()) return setWrong("Write what was said.");
    setSaving(true);
    setWrong("");
    const problem = await onCorrect(draft);
    setSaving(false);
    if (problem) setWrong(problem);
    else setDraft(null);
  }

  return (
    <View testID={`transcript-line-${line.segmentId}`} style={styles.line}>
      <Text style={styles.speaker}>
        {line.speakerName}
        <Text style={styles.time}>{`  ${time}`}</Text>
      </Text>
      {withheld ? (
        <Text style={styles.quiet}>Not kept: this person withdrew their consent.</Text>
      ) : draft === null ? (
        <Text accessibilityLanguage={line.language || undefined} style={styles.words}>
          {line.text}
        </Text>
      ) : (
        <View style={styles.form}>
          <Field
            label="Corrected text"
            multiline
            autoFocus
            maxLength={MAX_LINE}
            value={draft}
            onChangeText={(words) => {
              setDraft(words);
              setWrong("");
            }}
            error={wrong || undefined}
            testID="transcript-correction"
          />
          <View style={styles.buttons}>
            {saving ? null : <Button kind="line" label="Cancel" onPress={() => setDraft(null)} />}
            <Button label="Save" busy={saving} busyLabel="Saving…" onPress={() => void save()} testID="transcript-save" />
          </View>
        </View>
      )}
      {line.originalText && !withheld ? (
        <Text style={styles.quiet}>
          {`Corrected${line.editedByName ? ` by ${line.editedByName}` : ""}. Captured as: ${line.originalText}`}
        </Text>
      ) : null}
      {line.canCorrect && draft === null ? (
        <TextButton
          small
          label="Correct"
          spokenLabel={`Correct what ${line.speakerName} said at ${time}`}
          onPress={() => {
            setWrong("");
            setDraft(line.text);
          }}
          style={styles.correct}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  inset: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.md },
  line: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: space.xs,
    borderTopWidth: border.line,
    borderTopColor: color.line,
  },
  speaker: { ...text.label, color: color.ink },
  time: { ...text.meta, color: color.sub },
  words: { ...text.longText, color: color.ink },
  quiet: { ...text.meta, color: color.sub },
  correct: { alignSelf: "flex-start" },
  form: { gap: space.md, paddingTop: space.xs },
  buttons: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: space.near },
  nothing: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.lg },
});
