// No drawing: follows MeetingTools (sheet) and PersonPicker (choices)
// M9-T13.3: the polls of a meeting. Everyone votes, host and co-host make and close them. The server counts.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  MEETING_POLL_OPTION_MAX,
  MEETING_POLL_QUESTION_MAX,
  pollPercent,
  type MeetingPoll,
} from "../../../../../shared/communication/meetingLive";
import { BarRow } from "../../../ui/BarRow";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ProgressBar } from "../../../ui/ProgressBar";
import { RadioRow } from "../../../ui/RadioRow";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { CallField } from "../../calls/parts/CallField";
import { POLL_OPTIONS_MAX, type MeetingLive } from "./useMeetingLive";

export type MeetingPollsSheetProps = { open: boolean; onClose: () => void; live: MeetingLive };

const votes = (count: number) => (count === 1 ? "1 vote" : `${count} votes`);

export function MeetingPollsSheet({ open, onClose, live }: MeetingPollsSheetProps) {
  const say = useMessage();
  const [making, setMaking] = useState(false);
  const [closing, setClosing] = useState<MeetingPoll | null>(null);
  const { view, polls, problem } = live;
  const form = making && live.host;

  async function start() {
    if (!(await live.startPoll())) return;
    setMaking(false);
    say({ kind: "done", title: "Poll started", detail: "Everyone in the meeting can vote now." });
  }
  async function close(poll: MeetingPoll) {
    if (!(await live.closePoll(poll.id))) return;
    setClosing(null);
    say({ kind: "done", title: "Poll closed" });
  }

  return (
    <Sheet
      open={open}
      title={form ? "New poll" : "Polls"}
      busy={form && live.busy === "poll"}
      error={problem && !closing ? problem : undefined}
      onClose={() => {
        live.clearProblem();
        // The typed poll stays in useMeetingLive until it is started
        if (form) setMaking(false);
        else onClose();
      }}
      actions={
        form ? (
          <Button
            kind="primary"
            label="Start poll"
            icon={icons.send}
            busy={live.busy === "poll"}
            busyLabel="Starting…"
            testID="poll-start"
            onPress={() => void start()}
          />
        ) : live.host ? (
          <Button
            kind="primary"
            label="New poll"
            icon={icons.add}
            testID="poll-new"
            onPress={() => {
              live.clearProblem();
              setMaking(true);
            }}
          />
        ) : undefined
      }
    >
      {form ? (
        <View style={styles.form}>
          <CallField
            label="Question"
            required
            multiline
            maxLength={MEETING_POLL_QUESTION_MAX}
            value={live.question}
            testID="poll-question"
            onChangeText={live.setQuestion}
          />
          {live.options.map((option, index) => (
            <CallField
              key={index}
              label={`Option ${index + 1}`}
              required={index < 2}
              maxLength={MEETING_POLL_OPTION_MAX}
              value={option}
              testID={`poll-option-${index + 1}`}
              onChangeText={(words) => live.setOption(index, words)}
            />
          ))}
          {live.options.length < POLL_OPTIONS_MAX ? (
            <TextButton label="Add option" icon={icons.add} style={styles.start} testID="poll-add-option" onPress={live.addOption} />
          ) : null}
        </View>
      ) : (
        <>
          {live.loadError ? (
            <View style={styles.notice}>
              <Notice
                kind="red"
                text={live.loadError}
                action={live.stopped ? undefined : { label: "Try again", onPress: live.retry }}
              />
            </View>
          ) : null}
          {!view && !live.loadError ? <Loading label="Loading the polls" /> : null}
          {view && !polls.length ? (
            <ScreenState
              icon={icons.kpis}
              title="No polls yet"
              detail={live.host ? "Ask a question and everyone in the meeting can vote." : "The host can start a poll."}
            />
          ) : null}
          {polls.map((poll) => {
            const running = poll.state === "open";
            return (
              <View key={poll.id} testID="poll" style={styles.poll}>
                <SectionTitle title={poll.question} />
                {poll.options.map((option, index) => {
                  const percent = pollPercent(poll, index);
                  const count = poll.counts[index] ?? 0;
                  return running && live.canAct ? (
                    <View key={index}>
                      <RadioRow
                        label={option}
                        detail={`${percent}%, ${votes(count)}`}
                        selected={poll.myChoice === index}
                        onPress={() => {
                          if (poll.myChoice !== index) void live.vote(poll.id, index);
                        }}
                      />
                      <View style={styles.bar}>
                        <ProgressBar decorative value={count} max={poll.votes} spokenLabel={option} />
                      </View>
                    </View>
                  ) : (
                    <View key={index} style={styles.result}>
                      <BarRow
                        label={option}
                        value={count}
                        max={poll.votes}
                        valueText={`${percent}% (${count})`}
                        spokenLabel={`${option}: ${percent}%, ${votes(count)}${poll.myChoice === index ? ", your choice" : ""}`}
                      />
                    </View>
                  );
                })}
                <View style={styles.foot}>
                  <Text accessibilityLiveRegion="polite" style={styles.count}>
                    {[
                      `${poll.votes} of ${poll.audience} voted`,
                      !running && "Closed",
                      !(running && live.canAct) && poll.myChoice >= 0 && `You chose ${poll.options[poll.myChoice]}`,
                    ]
                      .filter(Boolean)
                      .join(". ")}
                  </Text>
                  {running && live.host ? (
                    <TextButton
                      label="Close poll"
                      spokenLabel={`Close poll: ${poll.question}`}
                      onPress={() => {
                        live.clearProblem();
                        setClosing(poll);
                      }}
                    />
                  ) : null}
                </View>
              </View>
            );
          })}
        </>
      )}
      <ConfirmSheet
        open={!!closing}
        title="Close this poll?"
        detail="Nobody can vote after that. Everyone still sees the result."
        confirmLabel="Close poll"
        confirmIcon={icons.lock}
        final
        busy={!!closing && live.busy === "close" + closing.id}
        busyLabel="Closing…"
        error={closing && problem ? problem : undefined}
        onConfirm={() => {
          if (closing) void close(closing);
        }}
        onClose={() => {
          live.clearProblem();
          setClosing(null);
        }}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  form: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.lg },
  start: { alignSelf: "flex-start" },
  notice: { paddingHorizontal: space.lg, paddingTop: space.xs },
  poll: { paddingBottom: space.md },
  bar: { paddingHorizontal: space.lg, paddingBottom: space.sm },
  result: { paddingHorizontal: space.lg },
  foot: {
    paddingTop: space.xs,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space.md,
  },
  count: { ...text.meta, color: color.sub, flexShrink: 1 },
});
