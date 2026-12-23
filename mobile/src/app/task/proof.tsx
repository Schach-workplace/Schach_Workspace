// One file of a task (features/tasks/ProofScreen.tsx).
import { useLocalSearchParams } from "expo-router";
import { ProofScreen } from "../../features/tasks/ProofScreen";
import { TaskGate } from "../../features/tasks/TaskGate";

export default function TaskProofRoute() {
  const { file = "" } = useLocalSearchParams<{ file?: string }>();
  return (
    <TaskGate page="/task/proof" title="File">
      {(id) => <ProofScreen id={id} fileId={file} />}
    </TaskGate>
  );
}
