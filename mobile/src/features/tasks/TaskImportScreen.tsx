// No drawing: follows NewTask
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { FeedbackContext } from "../../feedback";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { useMessage } from "../../ui/Message";
import { Meta } from "../../ui/Meta";
import { dayLabel } from "../../ui/MonthGrid";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";
import { phoneOffline } from "../shell/connection";
import { PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { ErrorLine } from "./TaskFormParts";
import { useTaskFile } from "./useTaskFile";

const PAGE = { page: "/task/import", title: "Add tasks from a file" };
const SHOWN = 5;
const tasksText = (count: number) => (count === 1 ? "1 task" : `${count} tasks`);

/** The reader of the file is shared with the website and says CSV. */
const simple = (words: string) => {
  const easy = words.replace(/\bCSV\b/g, "file");
  return easy.charAt(0).toUpperCase() + easy.slice(1);
};

/** This page tells the result itself, so the old banner stays quiet. */
export function TaskImportScreen() {
  return (
    <FeedbackContext.Provider value={null}>
      <ImportPage />
    </FeedbackContext.Provider>
  );
}

function ImportPage() {
  const { company, work } = useWorkspace();
  const { strip: connection } = useConnection();
  const say = useMessage();
  const file = useTaskFile([]);
  const [asking, setAsking] = useState(false);
  const { rows, rowErrors, error, busy, unanswered, projects } = file;

  // Without the data the role is not known: the access is checked again, and PageFrame covers the page
  if (work && !file.editable)
    return (
      <PageFrame {...PAGE}>
        <ScreenState
          icon={icons.lock}
          title="You cannot add tasks"
          detail="With your role you can look at tasks. Ask a leader when something must be done."
        />
      </PageFrame>
    );

  // With errors in rows the server has added nothing for sure, so another file is safe
  const refused = unanswered && rowErrors.length > 0;
  const lost = unanswered && !refused;
  const nameOf = (id: string) => work?.people.find((person) => person.id === id)?.name;

  function choose() {
    if (refused) file.abandon();
    void file.choose();
  }
  function send() {
    if (!file.canImport || refused) {
      say({ kind: "missing", title: "No file to import", detail: "Choose a file first." });
      return;
    }
    if (phoneOffline(connection)) {
      say({ kind: "failed", title: "No internet", detail: "Your file stays here. Try again when you are online." });
      return;
    }
    void file.confirmImport();
  }

  const note = busy
    ? "One moment"
    : lost
      ? "No answer yet"
      : refused
        ? "Nothing was added"
        : rows.length
          ? `${tasksText(rows.length)} ready`
          : "No file chosen yet";

  return (
    <PageFrame
      {...PAGE}
      strip={
        <ActionStrip note={note} noteIcon={icons.record}>
          <Button
            kind="primary"
            label={lost ? "Try again" : rows.length && !refused ? `Import ${tasksText(rows.length)}` : "Import tasks"}
            icon={lost ? icons.retry : icons.check}
            busy={busy}
            busyLabel="Working…"
            testID="import-send"
            onPress={send}
          />
        </ActionStrip>
      }
    >
      {file.notice ? (
        <View style={styles.part}>
          <Notice
            kind="green"
            icon={icons.check}
            text={file.notice}
            action={{
              label: "See the tasks",
              onPress: () => router.dismissTo({ pathname: "/(tabs)/work", params: { company } }),
            }}
          />
        </View>
      ) : null}
      {projects.error ? (
        <View style={styles.part}>
          <Notice
            kind="red"
            text="The projects did not load. They are needed to read the file."
            action={{ label: "Try again", onPress: projects.retry }}
          />
        </View>
      ) : null}

      <SectionTitle title="1. Get the sample file" />
      <View style={styles.part}>
        <Text style={styles.words}>It is a table with the right columns. Open it on a computer or here, and fill it in.</Text>
        <Button
          label="Get the sample file"
          icon={icons.save}
          busy={busy || (!file.ready && !projects.error)}
          busyLabel="One moment…"
          testID="import-sample"
          onPress={() => void file.shareTemplate()}
        />
      </View>

      <SectionTitle title="2. Choose a file" />
      <View style={styles.part}>
        <Text style={styles.words}>Up to 200 tasks. Save the table as CSV first.</Text>
        {lost ? null : (
          <Button
            label={rows.length || error ? "Choose another file" : "Choose a file"}
            icon={icons.sheetFile}
            busy={busy || (!file.ready && !projects.error)}
            busyLabel="One moment…"
            testID="import-choose"
            onPress={choose}
          />
        )}
      </View>

      <SectionTitle title="3. Check" />
      {lost && !busy ? (
        <View style={styles.part}>
          <ErrorLine error={simple(error) || undefined} />
          <Notice
            kind="red"
            icon={icons.lock}
            text="We do not know if the tasks were added. Try again is safe: it never adds them twice."
          />
          <TextButton label="Use another file instead" onPress={() => setAsking(true)} />
        </View>
      ) : null}
      {error && !lost ? (
        <View style={styles.part} testID="import-errors">
          <ErrorLine error={simple(error)} />
          {rowErrors.map((one) => (
            <ErrorLine key={one} error={simple(one)} />
          ))}
          <Text style={styles.words}>Nothing was added. Correct the file, then choose it again.</Text>
        </View>
      ) : null}
      {rows.length ? (
        <>
          <Text style={styles.count}>{`${tasksText(rows.length)} in this file`}</Text>
          {rows.slice(0, SHOWN).map((row, at) => {
            const owner = nameOf(row.ownerId);
            const due = row.dueDate ? dayLabel(row.dueDate) : "";
            return (
              <ListRow
                key={at}
                title={row.title}
                second={
                  <>
                    {owner ? <Meta icon={icons.person}>{owner}</Meta> : null}
                    {due ? <Meta icon={icons.date}>{due}</Meta> : null}
                  </>
                }
                spokenLabel={[row.title, owner, due].filter(Boolean).join(", ")}
                first={at === 0}
                testID="import-row"
              />
            );
          })}
          {rows.length > SHOWN ? <Text style={styles.count}>{`And ${rows.length - SHOWN} more`}</Text> : null}
        </>
      ) : !error && !lost ? (
        <View style={styles.part}>
          <Text style={styles.words}>The tasks of your file show here before anything is added.</Text>
        </View>
      ) : null}

      <ConfirmSheet
        open={asking}
        title="Use another file?"
        detail="The tasks you sent may already be there. Look in Tasks first, so that they do not stand there twice."
        confirmLabel="Use another file"
        onConfirm={() => {
          setAsking(false);
          file.abandon();
        }}
        onClose={() => setAsking(false)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  part: { paddingHorizontal: space.lg, paddingBottom: space.wide, gap: space.md, alignItems: "flex-start" },
  words: { ...text.note, color: color.sub },
  count: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingVertical: space.md },
});
