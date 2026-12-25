// No drawing: follows ChatDetails
// M8-T13 (G-CALL-C08): owners and moderators of a channel set up its voice room, rename it, make it a stage, archive it
// and delete it. The server checks the right and the version of every change again.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { HuddleState } from "../../../../../shared/communication/huddles";
import { STAGE_MAX_AUDIENCE } from "../../../../../shared/communication/stage";
import { client } from "../../../client";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { OnOff } from "../../../ui/OnOff";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import { useAdminAction } from "../../../useAdminAction";

const MAX_NAME = 80; // the server takes no more

export type VoiceRoomSettingsProps = {
  company: string;
  conversation: string;
  state: HuddleState;
  onChanged: () => Promise<void>; // reads the voice room again
};

type Step = "name" | "listeners" | "archive" | "delete";

/** Give it a key with the id and the version of the voice room: after a change it starts new. */
export function VoiceRoomSettings({ company, conversation, state, onChanged }: VoiceRoomSettingsProps) {
  const room = state.voiceRoom;
  const say = useMessage();
  const { busy, error, setError, run } = useAdminAction();
  const [step, setStep] = useState<{ what: Step; generation: number } | null>(null);
  const [name, setName] = useState(room?.name ?? "");
  const [listeners, setListeners] = useState(String(room?.audienceCap ?? STAGE_MAX_AUDIENCE));
  const [wrong, setWrong] = useState("");
  if (!state.canManage || (room && room.conversationId !== conversation)) return null;

  const archived = room?.state === "archived";
  const path = `/companies/${encodeURIComponent(company)}/conversations/${encodeURIComponent(conversation)}/voice-room`;
  const open = (what: Step) => {
    setError("");
    setWrong("");
    setName(room?.name ?? "");
    setListeners(String(room?.audienceCap ?? STAGE_MAX_AUDIENCE));
    setStep({ what, generation: client.generation });
  };
  const close = () => setStep(null);

  const change = (method: "POST" | "PATCH" | "DELETE", fields: object, done: string) =>
    void run(async (current) => {
      // The question was asked for another account: it must not decide for this one
      if (step && step.generation !== client.generation) return close();
      await client.request(
        path,
        method,
        room ? { expectedRoomId: room.id, expectedVersion: room.version, ...fields } : fields,
      );
      if (!current()) return;
      close();
      say({ kind: "done", title: done });
      await onChanged();
    });

  function saveName() {
    const next = name.trim();
    if (!next) return setWrong("Give the voice room a name.");
    if (next.length > MAX_NAME) return setWrong(`Use a name of up to ${MAX_NAME} characters.`);
    if (next === room?.name) return setWrong("This is the name of now. Write another one.");
    change(room ? "PATCH" : "POST", { name: next }, room ? "Name changed" : "Voice room ready");
  }
  function saveListeners() {
    const next = Number(listeners);
    if (!/^[1-9]\d*$/.test(listeners) || next > STAGE_MAX_AUDIENCE)
      return setWrong(`Write a number from 1 to ${STAGE_MAX_AUDIENCE}.`);
    if (next === room?.audienceCap) return setWrong("This is the number of now. Write another one.");
    change("PATCH", { audienceCap: next }, "Number of listeners changed");
  }
  function turnStage(stage: boolean) {
    if (state.session) {
      say({ kind: "info", title: "Somebody is in the voice room", detail: "You can change the stage after everyone has left." });
      return;
    }
    change("PATCH", { stage }, stage ? "The voice room is a stage now" : "The stage is off");
  }

  const what = step?.what;
  return (
    <View style={styles.all} testID="voice-room-settings">
      {error && !step ? (
        <Notice
          kind="red"
          text={error}
          action={{
            label: "Load again",
            spokenLabel: "Load the voice room again",
            onPress: () => {
              setError("");
              void onChanged();
            },
          }}
        />
      ) : null}
      {archived ? (
        <Notice icon={icons.history} text={`${room.name} is archived. Nobody can join until you open it again.`} />
      ) : null}
      <Card flush>
        {!room ? (
          <MenuRow
            icon={icons.add}
            label="Set up voice room"
            detail="People of this channel talk there. Nobody's phone rings"
            testID="voice-room-new"
            onPress={() => open("name")}
          />
        ) : archived ? (
          <MenuRow
            icon={icons.undo}
            label="Open again"
            spokenLabel="Open the voice room again"
            testID="voice-room-restore"
            onPress={() => change("PATCH", { archived: false }, "Voice room is open again")}
          />
        ) : (
          <>
            <MenuRow
              icon={icons.edit}
              label="Name"
              detail={room.name}
              testID="voice-room-name"
              onPress={() => open("name")}
            />
            <OnOff
              inCard
              icon={icons.speaking}
              label="Stage"
              detail={
                state.session
                  ? "This can change after everyone has left"
                  : "Listeners join with the microphone off. Moderators choose who speaks"
              }
              value={!!room.stage}
              busy={busy}
              onChange={turnStage}
            />
            {room.stage ? (
              <ListRow
                first
                title="Most listeners"
                second={String(room.audienceCap ?? STAGE_MAX_AUDIENCE)}
                testID="voice-room-listeners"
                onPress={() => open("listeners")}
              />
            ) : null}
          </>
        )}
      </Card>
      {room ? (
        <Card flush>
          {archived ? null : (
            <MenuRow
              icon={icons.history}
              label="Archive"
              spokenLabel="Archive the voice room"
              detail="You can open it again later"
              testID="voice-room-archive"
              onPress={() => open("archive")}
            />
          )}
          <MenuRow
            danger
            icon={icons.remove}
            label="Delete"
            spokenLabel="Delete the voice room"
            detail="The notes in the chat stay"
            testID="voice-room-delete"
            onPress={() => open("delete")}
          />
        </Card>
      ) : null}

      <Sheet
        open={what === "name"}
        title={room ? "Name of the voice room" : "New voice room"}
        onClose={close}
        busy={busy}
        error={error || undefined}
        actions={
          <Button
            kind="primary"
            label={room ? "Save" : "Set up"}
            icon={icons.check}
            busy={busy}
            busyLabel="Saving…"
            onPress={saveName}
            testID="voice-room-save-name"
          />
        }
      >
        <View style={styles.form}>
          <Field
            label="Name"
            required
            error={wrong || undefined}
            value={name}
            onChangeText={(next) => {
              setName(next);
              setWrong("");
            }}
            editable={!busy}
            testID="voice-room-name-field"
          />
        </View>
      </Sheet>
      <Sheet
        open={what === "listeners"}
        title="Most listeners"
        onClose={close}
        busy={busy}
        error={error || undefined}
        actions={
          <Button
            kind="primary"
            label="Save"
            icon={icons.check}
            busy={busy}
            busyLabel="Saving…"
            onPress={saveListeners}
            testID="voice-room-save-listeners"
          />
        }
      >
        <View style={styles.form}>
          <Text style={styles.quiet}>So many people can listen at the same time. Speakers do not count.</Text>
          <Field
            label="Number of listeners"
            help={`From 1 to ${STAGE_MAX_AUDIENCE}.`}
            error={wrong || undefined}
            keyboardType="number-pad"
            value={listeners}
            onChangeText={(next) => {
              setListeners(next);
              setWrong("");
            }}
            editable={!busy}
            testID="voice-room-listeners-field"
          />
        </View>
      </Sheet>
      <ConfirmSheet
        open={what === "archive"}
        title="Archive this voice room?"
        detail="A talk that runs now ends, and its webinar closes. You can open the voice room again later."
        confirmLabel="Archive voice room"
        confirmIcon={icons.history}
        busy={busy}
        busyLabel="Archiving…"
        error={error || undefined}
        onConfirm={() => change("PATCH", { archived: true }, "Voice room archived")}
        onClose={close}
      />
      <ConfirmSheet
        open={what === "delete"}
        title="Delete this voice room?"
        detail="Everyone in it is disconnected, and its webinar closes. The notes in the chat stay."
        confirmLabel="Delete voice room"
        confirmIcon={icons.remove}
        danger
        final
        busy={busy}
        busyLabel="Deleting…"
        error={error || undefined}
        onConfirm={() => change("DELETE", {}, "Voice room deleted")}
        onClose={close}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  all: { gap: space.md },
  form: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.fields },
  quiet: { ...text.note, color: color.sub },
});
