// No drawing: follows CallInfo
// M9-T16.2 (StageRoom, G-MEET-C33): People of a stage: On stage, Asking to speak, Invited, Listening, and the questions of
// the webinar. `useStage` runs in the call itself, because it must also work while this sheet is closed.
import { useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  stageAudienceLabel,
  stageOverLimitNotice,
  stageOwnActions,
  stageStatus,
  type StageAction,
  type StagePerson,
} from "../../../../../shared/communication/stage";
import { Avatar } from "../../../ui/Avatar";
import { Button } from "../../../ui/Button";
import { icons, type AppIcon } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Notice } from "../../../ui/Notice";
import { SearchField } from "../../../ui/SearchField";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { avatar, color, space, text } from "../../../ui/theme";
import { notAvailableText } from "../../shell/accessRule";
import { useListeners, type StageState } from "./useStage";
import { useWebinar } from "./useWebinar";
import { WebinarHost } from "./WebinarHost";
import { WebinarQuestions } from "./WebinarQuestions";

const ICON: Partial<Record<StageAction, AppIcon>> = {
  request: icons.raiseHand,
  accept_invite: icons.micOn,
  take_stage: icons.micOn,
  decline_invite: icons.close,
  cancel_request: icons.undo,
  step_down: icons.back,
};

export type StageSheetProps = {
  open: boolean; // false also while the app checks the access
  onClose: () => void;
  company: string;
  conversation: string;
  userId: string;
  stage: StageState;
  nameOf: (id: string) => string; // "" when unknown
};

type RowAction = { action: StageAction; label: string; primary?: boolean };

export function StageSheet({ open, onClose, company, conversation, userId, stage, nameOf }: StageSheetProps) {
  const { view, gone, problem, working, act } = stage;
  const name = (id: string) => (id === userId ? "You" : nameOf(id) || "Somebody");
  const row = (person: StagePerson, first: boolean, actions: RowAction[], known = name(person.userId)) => (
    <ListRow
      key={person.userId}
      first={first}
      lead={<Avatar person={{ id: person.userId, name: known }} size={avatar.row} decorative />}
      title={known}
      end={
        actions.length ? (
          <View style={styles.actions}>
            {actions.map(({ action, label, primary }) => (
              <Button
                key={action}
                kind={primary ? "dark" : "line"}
                label={label}
                spokenLabel={`${label}: ${known}`}
                busy={working === `${action} ${person.userId}`}
                onPress={() => void act(action, person)}
              />
            ))}
          </View>
        ) : undefined
      }
    />
  );
  const moderator = view?.me.moderator === true;
  const over = view ? stageOverLimitNotice(view) : "";
  const asked = new Set([...(view?.requests ?? []), ...(view?.invited ?? [])].map((one) => one.userId));
  return (
    <Sheet
      open={open && (!!view || gone)}
      title="Stage"
      onClose={onClose}
      error={problem || undefined}
      actions={
        view
          ? stageOwnActions(view.me).map(({ action, label, primary }) => (
              <Button
                key={action}
                kind={primary ? "primary" : "line"}
                label={label}
                icon={ICON[action]}
                busy={working === action}
                testID={`stage-${action}`}
                onPress={() => void act(action)}
              />
            ))
          : undefined
      }
    >
      {view ? (
        <>
          <View style={styles.box}>
            <Text accessibilityLiveRegion="polite" style={styles.status}>
              {stageStatus(view.me, stage.microphoneOn)}
            </Text>
            <Text style={styles.count}>{stageAudienceLabel(view)}</Text>
            {over ? <Notice text={over} /> : null}
          </View>
          <SectionTitle title="On stage" />
          {view.speakers.map((person, i) =>
            row(person, i === 0, moderator && person.userId !== userId ? [{ action: "demote", label: "Move to audience" }] : []),
          )}
          {view.speakers.length ? null : <Text style={styles.empty}>Nobody is on stage.</Text>}
          {moderator && view.requests.length ? (
            <>
              <SectionTitle title="Asking to speak" />
              {view.requests.map((person, i) =>
                row(person, i === 0, [
                  { action: "decline", label: "Not now" },
                  { action: "approve", label: "Let speak", primary: true },
                ]),
              )}
            </>
          ) : null}
          {moderator && view.invited.length ? (
            <>
              <SectionTitle title="Invited" />
              {view.invited.map((person, i) =>
                row(person, i === 0, [{ action: "withdraw_invite", label: "Take back" }]),
              )}
            </>
          ) : null}
          {moderator && view.audience > 0 ? (
            <Listening
              path={stage.path}
              active={open}
              skip={(id) => id === userId || asked.has(id)}
              row={(id, known, first) => row({ userId: id, revision: 0 }, first, [{ action: "invite", label: "Invite" }], known)}
            />
          ) : null}
          {open ? <Webinar company={company} conversation={conversation} name={name} /> : null}
        </>
      ) : gone ? (
        <View style={styles.box}>
          <Notice kind="red" text={notAvailableText} />
        </View>
      ) : null}
    </Sheet>
  );
}

type ListeningProps = {
  path: string;
  active: boolean;
  skip: (id: string) => boolean;
  row: (id: string, name: string, first: boolean) => ReactNode;
};
/** The listeners that a moderator can invite, by name or page by page. */
function Listening({ path, active, skip, row }: ListeningProps) {
  const { query, setQuery, listeners, hasMore, problem, loaded, more } = useListeners(path, active);
  const [waiting, setWaiting] = useState(false);
  const people = listeners.filter(({ userId }) => !skip(userId));
  return (
    <>
      <SectionTitle title="Listening" />
      <View style={styles.search}>
        <SearchField label="Find a listener" value={query} onChange={setQuery} />
      </View>
      {people.map((one, i) => row(one.userId, one.name, i === 0))}
      {loaded && !people.length && !problem ? <Text style={styles.empty}>No listener found.</Text> : null}
      {problem ? (
        <View style={styles.box}>
          <Notice kind="red" text={problem} />
        </View>
      ) : null}
      {hasMore ? (
        <View style={styles.box}>
          <Button
            label="Show more"
            busy={waiting}
            busyLabel="Loading…"
            style={styles.start}
            onPress={() => {
              setWaiting(true);
              void more().finally(() => setWaiting(false));
            }}
          />
        </View>
      ) : null}
    </>
  );
}

/** In the call only the questions and the buttons of the hosts: signing up is on the page of the webinar. */
function Webinar({ company, conversation, name }: { company: string; conversation: string; name: (id: string) => string }) {
  const state = useWebinar({ company, conversation, active: true });
  if (!state.webinar) return null;
  return (
    <>
      <WebinarQuestions state={state} nameOf={name} />
      {state.problem ? (
        <View style={styles.box}>
          <Notice kind="red" text={state.problem} />
        </View>
      ) : null}
      <WebinarHost state={state} visible nameOf={name} />
    </>
  );
}

const styles = StyleSheet.create({
  box: { paddingHorizontal: space.lg, paddingVertical: space.sm, gap: space.sm },
  status: { ...text.body, color: color.ink },
  count: { ...text.meta, color: color.sub },
  empty: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.sm },
  search: { paddingHorizontal: space.lg, paddingBottom: space.md },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: space.sm },
  start: { alignSelf: "flex-start" },
});
