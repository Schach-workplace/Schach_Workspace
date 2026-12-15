import { useState } from "react";
import { Action, Sheet, ui } from "./ConnectUI";
import { Box, Text, TextInput } from "./GluestackUI";
import { EmptyState, RecordCard, mobileUI } from "./MobileUI";
import type { WorkTask } from "./Workspace";
import { taskStatus } from "./taskPresentation";
import { emptyTaskFilters, filterTaskList } from "../../shared/taskFilters";

export default function WorkspaceTaskSearch({ tasks, onClose, onOpen }: {
  tasks: WorkTask[];
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(20);
  const searching = !!query.trim();
  const rows = searching ? filterTaskList(tasks, { ...emptyTaskFilters, search: query }, "") : [];
  return (
    <Sheet title="Search tasks" keyboard onClose={onClose}>
      <Text style={mobileUI.filterLabel}>Search this company</Text>
      <TextInput style={ui.input} accessibilityLabel="Search this company’s tasks"
        placeholder="Title, task code or tag" autoCorrect={false} returnKeyType="search"
        value={query} onChangeText={(value) => { setQuery(value); setLimit(20); }} />
      {searching && (
        <Box>
          <Text style={mobileUI.secondary} accessibilityLiveRegion="polite">
            {rows.length} {rows.length === 1 ? "task" : "tasks"} found
          </Text>
          {rows.slice(0, limit).map((task) => {
            const status = taskStatus(task.status);
            return (
              <RecordCard key={task.id} title={task.title} label={`Open task: ${task.title}`}
                reference={task.code} status={status.label} statusTone={status.tone}
                onPress={() => onOpen(task.id)} />
            );
          })}
          {rows.length === 0 && <EmptyState title="No matching tasks" description="Try another name, code or tag." />}
          {rows.length > limit && <Action title="Show more tasks" onPress={() => setLimit(limit + 20)} />}
        </Box>
      )}
    </Sheet>
  );
}
