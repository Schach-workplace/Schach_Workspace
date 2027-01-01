// No drawing: follows MeetingRecap. Only to read; correcting and deleting stay on the page of the transcripts.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { captionErrorText, captionTime, type TranscriptLine } from "../../../../../shared/communication/callCaptions";
import { nativeCaptionApi } from "../../../callCaptionsClient";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useAutoMore } from "../../../ui/loadMore";
import { Notice } from "../../../ui/Notice";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import { isRefused, notAvailableText } from "../../shell/accessRule";

export type MeetingTranscriptSheetProps = {
  open: boolean;
  company: string;
  id: string;
  title?: string; // the minutes call it the written record
  onClose: () => void;
};

export function MeetingTranscriptSheet({ open, company, id, title = "Transcript", onClose }: MeetingTranscriptSheetProps) {
  return (
    <Sheet open={open} title={title} onClose={onClose}>
      {/* Its words are read again each time, and never stay on the phone */}
      {open ? <Lines key={`${company} ${id}`} company={company} id={id} /> : null}
    </Sheet>
  );
}

function Lines({ company, id }: { company: string; id: string }) {
  const [lines, setLines] = useState<TranscriptLine[] | null>(null);
  const [next, setNext] = useState(0);
  const [problem, setProblem] = useState<{ text: string; again: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const reading = useRef(0);

  async function load(after: number) {
    const mine = ++reading.current;
    try {
      const page = await nativeCaptionApi(company).transcript(id, after);
      if (mine !== reading.current) return;
      setLines((old) => (after && old ? [...old, ...page.segments] : page.segments));
      setNext(page.next);
      setProblem(null);
    } catch (e) {
      if (mine !== reading.current) return;
      const refused = isRefused(e);
      if (refused) {
        setLines(null);
        setNext(0);
      }
      setProblem({ text: refused ? notAvailableText : captionErrorText(e), again: !refused });
    } finally {
      if (mine === reading.current) setBusy(false);
    }
  }
  const loadEvent = useEffectEvent(load);
  useEffect(() => {
    const cycle = reading;
    void Promise.resolve().then(() => loadEvent(0));
    return () => {
      cycle.current++;
    };
  }, []);
  const again = () => {
    setBusy(true);
    void load(lines ? next : 0);
  };
  useAutoMore({ more: !!lines && !!next, busy, failed: !!problem, load: again });

  return (
    <View style={styles.content}>
      {!lines && !problem ? <Loading label="Loading the transcript" /> : null}
      {lines && !lines.length ? <Text style={styles.words}>Nothing was written down.</Text> : null}
      {lines?.map((line) => (
        <View key={line.segmentId}>
          <Text style={styles.who}>{`${line.speakerName}, ${captionTime(line.startMs)}`}</Text>
          <Text style={styles.words}>
            {line.consentState === "withdrawn" ? "Not kept. This person took the permission back." : line.text}
          </Text>
        </View>
      ))}
      {problem ? (
        <Notice kind="red" text={problem.text} action={problem.again ? { label: "Try again", onPress: again } : undefined} />
      ) : next ? (
        <Button label="Show more" icon={icons.document} busy={busy} busyLabel="Loading…" onPress={again} style={styles.more} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.wide },
  who: { ...text.metaStrong, color: color.sub },
  words: { ...text.body, color: color.ink },
  more: { alignSelf: "flex-start" },
});
