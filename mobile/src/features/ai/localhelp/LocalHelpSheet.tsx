// No drawing: follows NewTask
// M3-T07.2: AI help on chosen records, from a task, a chat, a report, a goal or an expense.
import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { selectionIdentity } from "../../../../../shared/intelligence/selection";
import type { IntelligenceOperation } from "../../../../../shared/intelligence/types";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { RadioRow } from "../../../ui/RadioRow";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { Tick } from "../../../ui/Tick";
import { phoneOffline } from "../../shell/connection";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { MOST_RECORDS, useLocalHelp, type LocalHelpChoice, type SourceRead } from "./useLocalHelp";

const KINDS: Record<IntelligenceOperation, { label: string; detail: string }> = {
  summary: { label: "Summary", detail: "The main points, each with its source" },
  action_draft: { label: "Suggested tasks", detail: "You check each one before it is made" },
  transcript: { label: "Transcript", detail: "A voice recording as text" },
  report_explanation: { label: "Explain the numbers", detail: "What the facts say, in words" },
};

export type LocalHelpSheetProps = {
  choices: readonly LocalHelpChoice[];
  operation?: IntelligenceOperation;
  sourceRead?: SourceRead;
  onClose: () => void;
};

// Another company, person or right: everything starts new
export function LocalHelpSheet(props: LocalHelpSheetProps) {
  const w = useWorkspace();
  return <HelpSheet key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`} {...props} />;
}

function HelpSheet({ choices, operation = "summary", sourceRead, onClose }: LocalHelpSheetProps) {
  const { company, foreground } = useWorkspace();
  const { strip } = useConnection();
  const say = useMessage();
  const help = useLocalHelp({
    choices,
    operation,
    sourceRead,
    onStarted: (id) => {
      onClose();
      router.push({ pathname: "/intelligence/[id]", params: { company, id } });
    },
  });
  const { status, missing, unknown, busy } = help;

  function start() {
    if (phoneOffline(strip))
      say({ kind: "failed", title: "No internet", detail: "Nothing was sent. Start it when you are online." });
    else if (missing && !unknown) say({ kind: "missing", ...missing });
    else help.start();
  }

  const button = (
    <Button
      kind="primary"
      label={unknown ? "Try again" : "Start"}
      icon={unknown ? icons.retry : icons.askAi}
      busy={busy}
      busyLabel="Starting…"
      onPress={start}
      testID="local-help-start"
    />
  );
  return (
    <Sheet
      open
      title="AI help"
      onClose={onClose}
      busy={busy}
      error={help.error || undefined}
      actions={status === "ready" || unknown ? button : undefined}
    >
      {!foreground || status === "loading" ? (
        <Loading label="Looking at what AI can do here" />
      ) : status !== "ready" ? (
        <NoHelp status={status} onAgain={help.readAgain} />
      ) : unknown ? (
        <View style={styles.block}>
          <Notice
            kind="red"
            text="The answer to your last request did not arrive. Send it again first: it never starts twice."
          />
        </View>
      ) : (
        <>
          <View accessibilityRole="radiogroup" accessibilityLabel="Kind of help">
            {help.kinds.map((kind) => (
              <RadioRow
                key={kind}
                {...KINDS[kind]}
                selected={kind === help.kind}
                onPress={() => {
                  if (kind !== help.kind) help.chooseKind(kind);
                }}
              />
            ))}
          </View>
          <SectionTitle
            title="What it may read"
            end={<Text style={styles.count}>{`${help.count} of ${MOST_RECORDS}`}</Text>}
          />
          {help.waiting ? <Loading label="Reading the newest facts" /> : null}
          {help.rows.map((choice) => (
            <Tick
              key={selectionIdentity(choice.source)}
              label={choice.label}
              on={help.isOn(choice)}
              onChange={() => {
                if (!help.toggle(choice))
                  say({ kind: "missing", title: `${MOST_RECORDS} records are the most`, detail: "Remove one first." });
              }}
            />
          ))}
          {help.takeLatest ? (
            <View style={styles.block}>
              <Text style={styles.hint}>The facts you chose stay as they are, also when the report changes.</Text>
              <TextButton label="Take the newest facts" onPress={help.takeLatest} style={styles.link} />
            </View>
          ) : null}
          <View style={styles.block}>
            <Notice text="Only these records are read. It can be wrong. Check the source." />
          </View>
          <Tick
            label="I agree that these records are read"
            on={help.agreed}
            onChange={(yes) => {
              if (yes && !help.count && missing) say({ kind: "missing", ...missing });
              else help.agree(yes);
            }}
          />
          <View accessibilityLiveRegion="polite" collapsable={false} style={styles.block}>
            {missing ? <Text style={styles.hint}>{missing.title}</Text> : null}
            {help.checkAgain ? (
              <TextButton label="Check the records again" onPress={help.checkAgain} style={styles.link} />
            ) : null}
          </View>
        </>
      )}
    </Sheet>
  );
}

function NoHelp({ status, onAgain }: { status: "failed" | "none" | "refused" | "nothing"; onAgain: () => void }) {
  const again = { label: "Try again", icon: icons.retry, onPress: onAgain };
  if (status === "failed")
    return (
      <ScreenState
        icon={icons.failed}
        title="AI help did not load"
        detail="Check your internet, then try again."
        action={again}
      />
    );
  if (status === "none")
    return (
      <ScreenState
        icon={icons.askAi}
        title="AI help is not set up"
        detail="Your company has not switched it on yet. Ask the person who manages the company."
        action={again}
      />
    );
  return status === "refused" ? (
    <ScreenState
      icon={icons.lock}
      title="You cannot read this any more"
      detail="Your access may have changed. Close this and open the page again."
    />
  ) : (
    <ScreenState icon={icons.askAi} title="Nothing to read here" detail="Open a task, a chat or a report with content first." />
  );
}

const styles = StyleSheet.create({
  count: { ...text.meta, color: color.sub },
  block: { paddingHorizontal: space.lg, paddingVertical: space.md },
  hint: { ...text.note, color: color.sub },
  link: { alignSelf: "flex-start" },
});
