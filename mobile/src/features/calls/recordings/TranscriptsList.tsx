// No drawing: follows Meetings
// M8-T14.3: the transcripts of a chat. An owner or admin also has the switches for captions and minutes and the list of the
// whole company; the server refuses both to everybody else.
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { TranscriptView } from "../../../../../shared/communication/callCaptions";
import { nativeCaptionApi } from "../../../callCaptionsClient";
import { client } from "../../../client";
import { Card } from "../../../ui/Card";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { LoadMore, useRowsInSteps } from "../../../ui/loadMore";
import { Notice } from "../../../ui/Notice";
import { OnOff } from "../../../ui/OnOff";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { deletedIn, failedState, useCallHints, whenWords } from "./access";
import { TranscriptPage } from "./TranscriptPage";
import { useCaptionSettings, useRead } from "./useTranscripts";

export type TranscriptsListProps = { company: string; conversationId: string };

/** It has no list of its own to scroll: put it into a page or a sheet that scrolls. */
export function TranscriptsList(props: TranscriptsListProps) {
  const key = JSON.stringify([client.generation, props.company, props.conversationId]);
  return <Transcripts key={key} {...props} />;
}

function Transcripts({ company, conversationId }: TranscriptsListProps) {
  const api = useMemo(() => nativeCaptionApi(company), [company]);
  const [version, setVersion] = useState(0);
  const [everywhere, setEverywhere] = useState(false);
  const [open, setOpen] = useState("");
  const [now] = useState(() => Date.now());
  const captions = useCaptionSettings(api);
  const here = useRead(() => api.transcripts(conversationId), version, !everywhere);
  const all = useRead(() => api.companyTranscripts(), version, everywhere);
  useCallHints(company, everywhere ? null : conversationId, () => setVersion((value) => value + 1));

  const { data, loading, problem, unavailable, retry } = everywhere ? all : here;
  const rows = data ?? [];
  const steps = useRowsInSteps(rows);
  // Read from the list each time: a transcript that is gone closes its page
  const chosen = rows.find(({ id }) => id === open);
  const placeOf = (view: TranscriptView) => view.meetingTitle || view.roomTitle;
  const titleOf = (view: TranscriptView) => whenWords(view.startedAt, now) || "Transcript";
  const change = (next: boolean) => {
    setOpen("");
    setEverywhere(next);
  };

  return (
    <View testID="transcripts">
      {captions.settings ? (
        <View style={styles.inset}>
          <Card flush testID="transcripts-company">
            {captions.settings.configured ? (
              <OnOff
                inCard
                icon={icons.captions}
                label="Live captions in this company"
                detail={captions.settings.enabled ? "Calls can be written down" : "No call is written down"}
                value={captions.settings.enabled}
                busy={!!captions.saving}
                onChange={(enabled) => void captions.change(enabled)}
              />
            ) : null}
            {captions.settings.minutesEnabled === undefined ? null : (
              <OnOff
                inCard
                icon={icons.minutes}
                label="Write minutes of every meeting"
                detail={
                  captions.settings.minutesEnabled
                    ? "Everybody who took part gets them after the meeting"
                    : "No meeting is written down by itself"
                }
                value={captions.settings.minutesEnabled}
                busy={!!captions.saving}
                onChange={(enabled) => void captions.changeMinutes(enabled)}
              />
            )}
            {everywhere ? null : (
              <ListRow title="All company transcripts" onPress={() => change(true)} testID="transcripts-all" />
            )}
          </Card>
          {captions.problem ? <Notice kind="red" text={captions.problem} /> : null}
        </View>
      ) : null}
      <SectionTitle
        title={everywhere ? "All company transcripts" : "Transcripts"}
        end={everywhere ? <TextButton small label="Only this chat" onPress={() => change(false)} /> : undefined}
      />
      <Text style={styles.about}>The host, the people who agreed and company admins can read these. Minutes can be read by everybody who took part.</Text>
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
      {steps.rows.map((view, index) => {
        const facts = [placeOf(view), view.complete ? "" : "Still being written", deletedIn(view.expiresAt, now)];
        const title = titleOf(view);
        const minutes = view.purpose === "minutes";
        return (
          <ListRow
            key={view.id}
            first={index === 0}
            title={title}
            lead={<IconBox icon={icons.document} />}
            second={facts.filter(Boolean).join(", ")}
            spokenLabel={[title, minutes ? "written record" : "transcript", ...facts].filter(Boolean).join(", ")}
            onPress={() => setOpen(view.id)}
            end={
              view.callId ? (
                <TextButton
                  small
                  label={minutes ? "Minutes" : "Recap"}
                  spokenLabel={minutes ? `Minutes of the meeting of ${title}` : `Recap of the call of ${title}`}
                  onPress={() =>
                    router.push({ pathname: "/meeting/recap", params: { company, call: view.callId, chat: view.conversationId || conversationId, ...(view.occurrenceId ? { occurrence: view.occurrenceId } : {}) } })
                  }
                />
              ) : undefined
            }
            testID={`transcript-${view.id}`}
          />
        );
      })}
      <LoadMore more={steps.more} load={steps.showMore} testID="transcripts-more" />
      {rows.length > 0 ? null : loading ? (
        <Loading label="Loading transcripts" />
      ) : unavailable ? (
        <ScreenState
          icon={icons.notAllowed}
          title="You cannot see these"
          detail="Only the host, the people who agreed or took part, and company admins can read these."
        />
      ) : problem ? (
        <ScreenState {...failedState("Transcripts", problem, retry)} />
      ) : (
        <ScreenState
          icon={icons.captions}
          title="No transcripts"
          detail="When live captions are on in a call, its text comes here after the call."
        />
      )}
      {chosen ? (
        <TranscriptPage
          key={chosen.id}
          view={chosen}
          title={placeOf(chosen) || titleOf(chosen)}
          api={api}
          version={version}
          onClose={() => setOpen("")}
          onDeleted={() => {
            setOpen("");
            setVersion((value) => value + 1);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  inset: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.md },
  about: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.md },
});
