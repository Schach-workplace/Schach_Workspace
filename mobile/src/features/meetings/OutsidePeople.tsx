// M9-T19: People of a meeting on its page, for a host who is not in the call: who waits, who is in, and what the server
// lets this person do. In the running meeting room/MeetingLayer.tsx shows the same sheet.
import { useState } from "react";
import type { ModerationAction } from "../../../../shared/communication/meetingModeration";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons } from "../../ui/icons";
import { useMeetingModeration } from "../../useMeetingModeration";
import { peopleRows } from "./room/meetingPeople";
import { MeetingPeopleSheet } from "./room/MeetingPeopleSheet";
import { MuteAllSheet } from "./room/MuteAllSheet";
import { hostActions, PersonActionsSheet } from "./room/PersonActionsSheet";
import { WhoWaitsSheet } from "./room/WhoWaitsSheet";
import type { useLobby } from "./useLobby";

export type OutsidePeopleProps = {
  company: string;
  meetingId: string;
  occurrenceId: string;
  userId: string;
  /** The waiting room that the page reads already. */
  lobby: ReturnType<typeof useLobby>;
  nameOf: (userId: string) => string;
  onClose: () => void;
};

type Step = "" | "muteAll" | "whoWaits" | "end" | { person: string };

/** Mounted only while it is open. The caller gives it a key of company, meeting and date. */
export function OutsidePeople({ company, meetingId, occurrenceId, userId, lobby, nameOf, onClose }: OutsidePeopleProps) {
  const { state, busy, notice, run } = useMeetingModeration(company, meetingId, occurrenceId);
  const [step, setStep] = useState<Step>("");
  const me = state?.me;
  const rows = peopleRows({ participants: state?.participants ?? [], tiles: [], hands: [], me: userId, myName: nameOf(userId) });
  const chosen = typeof step === "object" ? rows.find(({ key }) => key === step.person) : undefined;
  const actions = chosen ? hostActions(chosen, me, userId) : [];
  const error = notice || undefined;
  const list = () => setStep("");
  const act = (action: ModerationAction, options: Parameters<typeof run>[2] = {}) =>
    run(options.target ? `${action}:${options.target.id}` : action, action, options);

  if (chosen && actions.length)
    return (
      <PersonActionsSheet
        key={chosen.key}
        row={chosen}
        actions={actions}
        onClose={list}
        onAction={({ action }) => act(action, { target: chosen.participant ?? undefined })}
        busy={busy}
        error={error}
      />
    );
  if (step === "muteAll" && me?.canModerate)
    return (
      <MuteAllSheet
        onClose={list}
        onMute={(allowUnmute) =>
          void act("mute_all", { allowUnmute }).then((done) => {
            if (done) list();
          })
        }
        busy={busy === "mute_all"}
        error={error}
      />
    );
  if (step === "whoWaits" && lobby.host) return <WhoWaitsSheet lobby={lobby} onClose={list} />;
  if (step === "end" && me?.canEndForAll)
    return (
      <ConfirmSheet
        open
        title="End the meeting?"
        detail="It stops for all people in it."
        confirmLabel="End for everyone"
        confirmIcon={icons.stop}
        danger
        final
        busy={busy === "end_for_all"}
        busyLabel="Ending…"
        error={error}
        onConfirm={() =>
          void act("end_for_all").then((done) => {
            if (done) onClose();
          })
        }
        onClose={list}
      />
    );
  return (
    <MeetingPeopleSheet
      open
      outside
      onClose={onClose}
      rows={rows}
      lobby={lobby}
      moderation={state}
      nameOf={nameOf}
      canOpen={(row) => hostActions(row, me, userId).length > 0}
      onPerson={(row) => setStep({ person: row.key })}
      onLetBackIn={(target) => void act("readmit", { target })}
      onMuteAll={() => setStep("muteAll")}
      onAllowMicrophones={() => void act("set_allow_unmute", { allowUnmute: true })}
      onWhoWaits={() => setStep("whoWaits")}
      onTakeOver={() => void act("claim_host")}
      onEndForAll={me?.canEndForAll && !state?.ended && state?.callId ? () => setStep("end") : undefined}
      busy={busy}
      error={error ?? (lobby.readError || undefined)}
    />
  );
}
