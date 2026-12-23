import { Text, Box } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import { copy as copyStyle } from "./copy";
import { useTaskFile } from "./features/tasks/useTaskFile";
import type { TaskCsvTask } from "./taskCsvModel";

// The old page for the table file. Its logic is in useTaskFile; the page goes
// away when TaskImport is drawn and built (M4-T10.3).
export default function TaskCsv({
  tasks,
  onClose,
}: {
  tasks: TaskCsvTask[];
  onClose: () => void;
}) {
  const file = useTaskFile(tasks);
  return (
    <Sheet
      title="Tasks CSV"
      onClose={() => {
        if (!file.working()) onClose();
      }}
    >
      {file.projects.error ? (
        <Box style={copyStyle.stack}>
          <Text accessibilityRole="alert">{file.projects.error}</Text>
          {!file.projects.denied && (
            <Action title="Retry projects" onPress={file.projects.retry} />
          )}
        </Box>
      ) : (
        !file.ready && (
          <Text style={ui.subtitle}>Checking authorized projects…</Text>
        )
      )}
      <Text style={ui.name}>Export</Text>
      <Text style={ui.subtitle}>
        Exports the tasks currently shown on Work, as in the browser.
      </Text>
      <Action
        title={`Export ${tasks.length} shown tasks`}
        disabled={file.busy || !file.ready}
        onPress={() => void file.exportShown()}
      />
      {!file.editable ? (
        <Text style={ui.subtitle}>
          Viewers can export visible tasks. Importing requires a role that can
          create tasks.
        </Text>
      ) : (
        <>
          <Text style={ui.name}>Import</Text>
          <Text style={ui.subtitle}>
            Use exact department and project names, and existing owner emails.
            The whole import is validated together; failed rows are never
            partially added. Up to 200 tasks.
          </Text>
          <Action
            title="Share CSV template"
            disabled={file.busy || !file.ready}
            onPress={() => void file.shareTemplate()}
          />
          <Action
            title="Choose CSV"
            disabled={file.busy || !file.ready || file.unanswered}
            onPress={() => void file.choose()}
          />
          {file.rows.length > 0 && (
            <Box style={copyStyle.stack}>
              <Text style={ui.name}>
                {`${file.rows.length} tasks ready to import`}
              </Text>
              {file.rows.slice(0, 5).map((r, i) => (
                <Text key={i} style={ui.subtitle}>
                  {r.title}
                </Text>
              ))}
              {file.rows.length > 5 && (
                <Text style={ui.subtitle}>
                  {`And ${file.rows.length - 5} more`}
                </Text>
              )}
            </Box>
          )}
          {file.unanswered && (
            <Text accessibilityRole="alert">
              The previous import may already exist. Retry its original frozen
              rows; choosing another CSV will not replace this attempt.
            </Text>
          )}
          {file.unanswered && (
            <Action
              title="Abandon retry; prior work may exist"
              disabled={file.busy}
              onPress={file.abandon}
            />
          )}
          <Action
            primary
            title={
              file.busy
                ? "Importing…"
                : file.unanswered
                  ? "Retry same import"
                  : file.rows.length
                    ? `Import ${file.rows.length} tasks`
                    : "Import tasks"
            }
            disabled={file.busy || !file.canImport}
            onPress={() => void file.confirmImport()}
          />
        </>
      )}
      {!!file.error && <Text accessibilityRole="alert">{file.error}</Text>}
      {file.rowErrors.map((message) => (
        <Text key={message} accessibilityRole="alert">
          {message}
        </Text>
      ))}
      {!!file.notice && <Text accessibilityLiveRegion="polite">{file.notice}</Text>}
    </Sheet>
  );
}
