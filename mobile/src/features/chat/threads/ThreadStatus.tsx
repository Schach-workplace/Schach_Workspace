// No drawing: follows ChatDetails
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { MAX_TOPIC_TAGS, type ThreadSummary } from "../../../../../shared/communication/threads";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { Meta } from "../../../ui/Meta";
import { Notice } from "../../../ui/Notice";
import { RadioRow } from "../../../ui/RadioRow";
import { Sheet } from "../../../ui/Sheet";
import { border, color, space } from "../../../ui/theme";
import { answersWords, newAnswersWords } from "./threadWords";
import { useThreadActions } from "./useThreadActions";
import type { ThreadCommand } from "./useThreadList";

export type ThreadStatusProps = {
  summary: ThreadSummary;
  offeredTags: string[]; // the tags of the forum channel
  command: ThreadCommand;
  onSummary: (summary: ThreadSummary) => void;
};

// M7-T16.3: follow, and for a topic: open or resolved, and its tags. Without the right to change it the
// person only reads them. Outlined buttons, because the one orange button of the page is Send
export function ThreadStatus({ summary, offeredTags, command, onSummary }: ThreadStatusProps) {
  const say = useMessage();
  const { busy, error, follow, toggleResolved, toggleTag } = useThreadActions(summary, command, onSummary);
  const [tagging, setTagging] = useState(false);
  const { forum, resolved, following, tags } = summary;
  const mayChange = forum && summary.canEdit;
  const unread = newAnswersWords(summary.unread);

  async function finish(change: Promise<boolean>, title: string) {
    if (await change) say({ kind: "done", title });
  }
  const full = tags.length >= MAX_TOPIC_TAGS;

  return (
    <View style={styles.status} testID="thread-status">
      <View style={styles.facts}>
        <Meta icon={icons.message}>{[answersWords(summary.replyCount), unread].filter(Boolean).join(", ")}</Meta>
        {forum ? <Meta icon={resolved ? icons.done : icons.todo}>{resolved ? "Resolved" : "Open"}</Meta> : null}
        {tags.length ? <Meta icon={icons.tag}>{tags.join(", ")}</Meta> : null}
      </View>
      {summary.canFollow || mayChange ? (
        <View style={styles.buttons}>
          {summary.canFollow ? (
            <Button
              kind="line"
              label={following ? "Stop following" : "Follow"}
              icon={following ? icons.pauseAlerts : icons.inbox}
              busy={busy}
              onPress={() =>
                void finish(follow(!following), following ? "You do not follow this now" : "You follow this now")
              }
              testID="thread-follow"
            />
          ) : null}
          {mayChange ? (
            <Button
              kind="line"
              label={resolved ? "Open again" : "Mark as resolved"}
              icon={resolved ? icons.undo : icons.done}
              busy={busy}
              onPress={() => void finish(toggleResolved(), resolved ? "Topic is open again" : "Topic is resolved")}
              testID="thread-resolve"
            />
          ) : null}
          {mayChange && offeredTags.length ? (
            <Button kind="line" label="Tags" icon={icons.tag} onPress={() => setTagging(true)} testID="thread-tags" />
          ) : null}
        </View>
      ) : null}
      {error && !tagging ? <Notice kind="red" text={error} /> : null}

      <Sheet open={tagging} title="Tags of this topic" onClose={() => setTagging(false)} error={error || undefined}>
        <View style={styles.note}>
          <Notice text={full ? `A topic has at most ${MAX_TOPIC_TAGS} tags. Take one away first.` : `Choose up to ${MAX_TOPIC_TAGS} tags.`} />
        </View>
        {offeredTags.map((tag) => {
          const selected = tags.includes(tag);
          return (
            <RadioRow
              key={tag}
              label={tag}
              multiple
              selected={selected}
              onPress={() => {
                if (selected || !full) void toggleTag(tag, offeredTags);
              }}
            />
          );
        })}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  status: {
    gap: space.near,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderBottomWidth: border.line,
    borderColor: color.line,
  },
  facts: { flexDirection: "row", flexWrap: "wrap", columnGap: space.wide, rowGap: space.xs },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: space.near },
  note: { paddingHorizontal: space.lg, paddingBottom: space.md },
});
