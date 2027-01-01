// No drawing: follows Meetings
// M8-T14.2: recordings to play and to delete. The server lists only what this person may see. The film comes from the
// protected address with the session, never from a public one, and is not kept on the phone.
import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  RECORDING_AUDIENCE_TEXT,
  RECORDING_KEPT_TEXT,
  recordingFailureText,
  recordingKeptText,
  recordingLengthText,
  recordingStateLabel,
  type CallRecordingView,
} from "../../../../../shared/communication/callRecording";
import { recordingFile, recordingPlayUri } from "../../../callRecordingClient";
import { client } from "../../../client";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { useAutoMore } from "../../../ui/loadMore";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { VideoPlayer } from "../../../ui/VideoPlayer";
import { FileGone, saveToPhone } from "../../chat/viewer/phoneFile";
import { deletedIn, failedState, whenWords } from "./access";
import { useRecordings, type RecordingsOf } from "./useRecordings";

export type RecordingsListProps = RecordingsOf & {
  onRecap?: (callId: string) => void; // opens the recaps of the call. The server decides what is in them
  recapLabel?: string; // "Minutes" for a meeting that was written down by itself
  last?: boolean; // false: something stands under the list, so the next part comes only with the button
};

const nothing = () => {};

/** It has no list of its own to scroll: put it into a page or a sheet that scrolls. */
export function RecordingsList(props: RecordingsListProps) {
  // Another person, company or chat never sees the rows of the one before
  const key = JSON.stringify([client.generation, props.company, props.conversationId, props.occurrenceId]);
  return <Recordings key={key} {...props} />;
}

const kindWords = ({ mimeType }: CallRecordingView) =>
  mimeType?.startsWith("audio/") ? "Voice recording" : mimeType?.startsWith("video/") ? "Video recording" : "Call recording";

function Recordings({ onRecap, recapLabel = "Recap", last = true, ...of }: RecordingsListProps) {
  const { rows, loading, problem, unavailable, more, retry, remove } = useRecordings(of);
  useAutoMore({ more: last && !!more, busy: loading, failed: !!problem, load: more ?? nothing });
  const say = useMessage();
  const [now] = useState(() => Date.now());
  const [sheet, setSheet] = useState<{ id: string; show: "player" | "menu" | "delete" } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState("");
  const saving = useRef(false);
  const everywhere = of.conversationId === null;

  // Read from the list each time: a recording that is gone, or that may not be played any more, closes its sheet
  const chosen = sheet ? rows.find(({ id }) => id === sheet.id) : undefined;
  const show = sheet?.show;
  const close = () => setSheet(null);
  const titleOf = (view: CallRecordingView) => whenWords(view.startedAt || view.requestedAt, now) || kindWords(view);
  const placeOf = (view: CallRecordingView) => view.meetingTitle || view.roomTitle || (everywhere ? "Direct call" : "");

  async function save(view: CallRecordingView) {
    if (saving.current) return;
    saving.current = true;
    close();
    const file = recordingFile(of.company, view, placeOf(view));
    say({ kind: "working", title: "Getting the recording", detail: "Keep the app open. Then choose a folder." });
    try {
      if (await saveToPhone(file)) say({ kind: "done", title: "Recording saved", detail: file.name });
      else say({ kind: "info", title: "Recording not saved", detail: "You did not choose a folder." });
    } catch (error) {
      say(
        error instanceof FileGone
          ? { kind: "missing", title: "This recording is no longer there" }
          : {
              kind: "failed",
              title: "Recording not saved",
              detail: "Check your connection and the free space of the phone.",
              action: { label: "Try again", onPress: () => void save(view) },
            },
      );
    } finally {
      saving.current = false;
    }
  }

  async function deleteIt(id: string) {
    setDeleting(true);
    setFailed("");
    const result = await remove(id);
    setDeleting(false);
    if (result === "done" || result === "gone") {
      close();
      say(
        result === "done"
          ? { kind: "done", title: "Recording deleted" }
          : { kind: "info", title: "This recording was deleted before" },
      );
    } else setFailed(result.offline ? "No internet. The recording was not deleted." : `Not deleted. ${result.words}`);
  }

  return (
    <View testID="recordings">
      <SectionTitle title={everywhere ? "All call recordings" : "Recordings"} />
      <Text style={styles.about}>
        {`${RECORDING_AUDIENCE_TEXT} ${RECORDING_KEPT_TEXT}`}
      </Text>
      {problem && rows.length > 0 ? (
        <View style={styles.inset}>
          <Notice
            kind="red"
            icon={problem.offline ? icons.offline : undefined}
            text={`${problem.offline ? "No internet." : "The list did not load."} You see the last one.`}
            action={{ label: "Try again", onPress: retry }}
          />
        </View>
      ) : null}
      {rows.map((view, index) => {
        const state = view.state === "ready" ? "" : recordingStateLabel(view.state);
        const facts = [placeOf(view), kindWords(view), recordingLengthText(view), state, deletedIn(view.expiresAt, now)];
        const notes = [
          view.state === "failed" ? recordingFailureText(view.reason) : "",
          recordingKeptText(view),
          view.access === "admin" ? "You can play this as a company admin" : "",
        ];
        const title = titleOf(view);
        const menu = !!view.canPlay || !!view.canDelete || (!!onRecap && !!view.callId);
        return (
          <ListRow
            key={view.id}
            first={index === 0}
            title={title}
            lead={<IconBox icon={view.mimeType?.startsWith("audio/") ? icons.micOn : icons.cameraOn} />}
            second={[facts.filter(Boolean).join(", "), ...notes.filter(Boolean)].join("\n")}
            onPress={view.canPlay ? () => setSheet({ id: view.id, show: "player" }) : undefined}
            spokenLabel={[title, ...facts, ...notes, view.canPlay ? "Play" : ""].filter(Boolean).join(", ")}
            end={
              menu ? (
                <TextButton
                  small
                  label="More"
                  spokenLabel={`More for the recording of ${title}`}
                  onPress={() => setSheet({ id: view.id, show: "menu" })}
                  testID={`recording-more-${view.id}`}
                />
              ) : undefined
            }
            testID={`recording-${view.id}`}
          />
        );
      })}
      {loading ? (
        <Loading label="Loading recordings" />
      ) : more ? (
        <View style={styles.inset}>
          <Button kind="line" label="Load more" spokenLabel="Load more recordings" onPress={more} testID="recordings-load-more" />
        </View>
      ) : null}
      {loading || rows.length > 0 ? null : unavailable ? (
        <ScreenState
          icon={icons.notAllowed}
          title="You cannot see these"
          detail="Only people who were in the call and company admins can open its recordings."
        />
      ) : problem ? (
        <ScreenState {...failedState("Recordings", problem, retry)} />
      ) : (
        <ScreenState
          icon={icons.record}
          title="No recordings"
          detail="When a call is recorded, the recording comes here after the call."
        />
      )}

      {chosen?.canPlay ? (
        <Sheet open={show === "player"} title={titleOf(chosen)} onClose={close}>
          <View style={styles.player}>
            {show === "player" ? (
              <VideoPlayer
                uri={recordingPlayUri(of.company, chosen.id)}
                headers={{ Authorization: `Bearer ${client.token}` }}
                name={`${kindWords(chosen)}, ${titleOf(chosen)}`}
                autoPlay
              />
            ) : null}
          </View>
        </Sheet>
      ) : null}
      {chosen ? (
        <Sheet open={show === "menu"} title={titleOf(chosen)} onClose={close}>
          {chosen.canPlay ? (
            <MenuRow
              icon={icons.save}
              label="Save to this phone"
              detail={deletedIn(chosen.expiresAt, now) || "You choose the folder"}
              onPress={() => void save(chosen)}
              testID="recording-save"
            />
          ) : null}
          {onRecap && chosen.callId ? (
            <MenuRow
              icon={icons.notes}
              label={recapLabel}
              detail="What was said and decided in this call"
              onPress={() => {
                close();
                onRecap(chosen.callId);
              }}
              testID="recording-recap"
            />
          ) : null}
          {chosen.canDelete ? (
            <MenuRow
              danger
              icon={icons.remove}
              label="Delete"
              detail="For everyone who can play it"
              onPress={() => {
                setFailed("");
                setSheet({ id: chosen.id, show: "delete" });
              }}
              testID="recording-delete"
            />
          ) : null}
        </Sheet>
      ) : null}
      {chosen?.canDelete ? (
        <ConfirmSheet
          open={show === "delete"}
          title="Delete this recording?"
          detail={`The recording of ${titleOf(chosen)} is deleted. Nobody can play it any more.`}
          confirmLabel="Delete recording"
          confirmIcon={icons.remove}
          danger
          final
          busy={deleting}
          busyLabel="Deleting…"
          error={failed || undefined}
          onConfirm={() => void deleteIt(chosen.id)}
          onClose={close}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  about: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.md },
  inset: { paddingHorizontal: space.lg, paddingVertical: space.md, alignItems: "flex-start" },
  player: { paddingHorizontal: space.lg, paddingBottom: space.lg },
});
