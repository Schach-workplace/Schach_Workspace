// No drawing: follows RejectSheet
// M11-T29.3: the named reviewer publishes a guide or sends it back with a reason.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { KnowledgeArticle } from "../../../../shared/knowledge/types";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { RadioRow } from "../../ui/RadioRow";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";
import { Tick } from "../../ui/Tick";
import { companyDate } from "../../workDates";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { guideReaders } from "./guideWords";
import { GUIDE_MOST, useGuideReview, type GuideDecision } from "./useGuideForm";

export type GuideReviewSheetProps = {
  article: KnowledgeArticle; // the newest version, which the page under the sheet shows
  onClose: () => void;
  onCommitted: (decision: GuideDecision) => void;
  onSaved?: () => void;
};

export function GuideReviewSheet({ article: newest, onClose, onCommitted, onSaved }: GuideReviewSheetProps) {
  const { work } = useWorkspace();
  const form = useGuideReview({ article: newest, onCommitted, onSaved });
  const { article, shown, busy, unknown, changed } = form;
  const [tried, setTried] = useState(false);
  const [now] = useState(() => new Date());

  const writer = work?.people.find(({ id }) => id === article.ownerId)?.name ?? "The writer";
  const publishes = shown.decision === "publish";
  // The server refuses it, and only the writer can set another date
  const dateOver = publishes && article.reviewDueDate < companyDate(now, work?.company.timezone || "Asia/Kolkata");
  const noReason = !shown.reason.trim();

  function send() {
    if (form.canSend && !changed && !(dateOver && !unknown)) void form.send();
    else setTried(true);
  }

  return (
    <Sheet
      open
      title="Check this guide"
      onClose={onClose}
      busy={busy}
      error={
        unknown
          ? "We do not know if your decision was saved. Try again is safe: it never counts twice."
          : changed
            ? undefined
            : form.error ||
              (tried && !noReason && !form.confirmed ? "Read the guide, then tick that you checked it." : undefined)
      }
      actions={
        <Button
          kind="primary"
          label={unknown ? "Try again" : publishes ? "Publish" : "Send back"}
          icon={unknown ? icons.retry : publishes ? icons.check : icons.undo}
          busy={busy}
          busyLabel={publishes ? "Publishing…" : "Sending back…"}
          testID="guide-decide"
          onPress={send}
        />
      }
    >
      <View style={styles.about}>
        <Text style={styles.title}>{article.title}</Text>
        <Text style={styles.small}>{`Version ${article.version}, written by ${writer}`}</Text>
        <Text style={styles.small}>
          {`After publishing, ${guideReaders(article, "the writer", work?.people ?? [])} can read it.`}
        </Text>
      </View>
      {changed ? (
        <View style={styles.around}>
          <Notice
            kind="red"
            text="The writer changed this guide after you began. Close this and read the new version first. Your reason is kept."
            action={{ label: "I read the new version", onPress: form.goOn }}
          />
        </View>
      ) : null}
      <View pointerEvents={form.locked ? "none" : "auto"}>
        <View accessibilityRole="radiogroup" accessibilityLabel="Your decision">
          <RadioRow
            label="Publish"
            detail="Others can read it at once"
            selected={publishes}
            onPress={() => form.set({ decision: "publish" })}
          />
          <RadioRow
            label="Send back"
            detail="The writer changes it, then you check it again"
            selected={!publishes}
            onPress={() => form.set({ decision: "return" })}
          />
        </View>
        {dateOver && !unknown ? (
          <View style={styles.around}>
            <Notice
              kind="red"
              text={`The day of the next check is over. ${writer} must set a new day before you can publish. Send the guide back and say so.`}
            />
          </View>
        ) : null}
        <View style={styles.around}>
          <Field
            label="Reason"
            required
            multiline
            maxLength={GUIDE_MOST.reason}
            editable={!form.locked}
            help="The writer reads it."
            value={shown.reason}
            onChangeText={(reason) => form.set({ reason })}
            error={tried && noReason ? "Write why you decide so." : undefined}
            testID="guide-reason"
          />
        </View>
        {unknown ? null : (
          <Tick label="I read the guide and looked who can read it" on={form.confirmed} onChange={form.setConfirmed} />
        )}
      </View>
      {unknown ? (
        <View style={styles.around}>
          <TextButton label="Stop trying" onPress={form.discard} />
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  about: { paddingHorizontal: space.lg, paddingBottom: space.wide, gap: space.xxs },
  title: { ...text.rowTitle, color: color.ink },
  small: { ...text.meta, color: color.sub },
  around: { paddingVertical: space.wide, paddingHorizontal: space.lg, alignItems: "stretch" },
});
