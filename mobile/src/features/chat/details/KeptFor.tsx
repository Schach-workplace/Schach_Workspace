import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { retentionNotice, roomRetentionPath, type RoomRetention } from "../../../../../shared/communication/policy";
import { client } from "../../../client";
import { RetentionEditor } from "../../../RetentionEditor";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";

export type KeptForProps = { company: string; conversation: string };

// M7-T13.4: how long the server keeps the messages, files and recordings of this chat
export function KeptFor({ company, conversation }: KeptForProps) {
  const path = `/companies/${encodeURIComponent(company)}${roomRetentionPath(conversation)}`;
  const [known, setKnown] = useState<{ path: string; view: RoomRetention } | null>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    let current = true;
    client
      .request<RoomRetention>(path)
      .then((view) => {
        if (current) setKnown({ path, view });
      })
      .catch(() => {
        if (current) setKnown(null); // an older server does not say it: then nothing is shown
      });
    return () => {
      current = false;
    };
  }, [path]);

  const view = known?.path === path ? known.view : null;
  if (!view?.retention) return null;
  return (
    <>
      <SectionTitle
        title="Kept for"
        end={
          view.canEdit ? (
            <TextButton label="Change" spokenLabel="Change how long this chat is kept" onPress={() => setEditing(true)} />
          ) : undefined
        }
      />
      <Text style={styles.words}>{retentionNotice({ ...view, onHold: false })}</Text>
      {view.onHold ? <Text style={[styles.words, styles.paused]}>Automatic deletion is paused.</Text> : null}
      <View style={styles.end} />
      <Sheet open={editing} title="Kept for" onClose={() => setEditing(false)}>
        <View style={styles.editor}>
          {/* The editor of before, until company settings get their new page (M11) */}
          <RetentionEditor<RoomRetention>
            key={view.version}
            path={path}
            view={view}
            onSaved={(next) => setKnown({ path, view: next })}
          />
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  words: { ...text.note, color: color.sub, paddingHorizontal: space.lg },
  paused: { ...text.noteStrong, color: color.ink, paddingTop: space.sm },
  end: { height: space.block },
  editor: { paddingHorizontal: space.lg, paddingBottom: space.xl },
});
