import {
  EmptyState,
  RecordCard,
  ScreenHeading,
  StatusNotice,
  mobileUI,
} from "./MobileUI";
import { useState } from "react";
import { FlatList } from "react-native";
import { router } from "expo-router";
import { Page, useWorkspace } from "./Workspace";
import { Action } from "./ConnectUI";
import { useExecutionRead } from "./execution";
import GoalMetadataForm from "./GoalMetadataForm";
import { notAvailableText } from "./features/shell/accessRule";
import type { MeasuredGoal } from "../../shared/goals/types";
export default function GoalsScreen() {
  const w = useWorkspace();
  const q = useExecutionRead<{ goals: MeasuredGoal[] }>("/goals");
  const [creating, setCreating] = useState(false);
  return (
    <Page scroll={false} safeBottom>
      <ScreenHeading
        title="Goals"
        description="Track independently recorded results against a baseline and target."
        action={["founder", "ceo", "admin", "head", "manager"].includes(w.work?.me.role ?? "") ? (
          <Action title="New measured goal" primary onPress={() => setCreating(true)} />
        ) : undefined}
      />
      <FlatList
        data={q.ready ? (q.data?.goals ?? []) : []}
        keyExtractor={(g) => g.id}
        contentContainerStyle={mobileUI.listContent}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          q.error ? (
            <StatusNotice
              tone="error"
              action={<Action title="Retry goals" onPress={() => q.retry()} />}
            >
              {q.denied ? notAvailableText : q.error}
            </StatusNotice>
          ) : q.ready ? (
            <EmptyState
              title="No goals to show"
              description="Goals available to your current company role appear here."
            />
          ) : (
            <StatusNotice>Checking current goals…</StatusNotice>
          )
        }
        renderItem={({ item: g }) => (
          <RecordCard
            title={g.name}
            label={"Open " + g.name}
            status={g.current === g.target ? "At target" : g.current === g.baseline ? "At baseline" : "Latest measurement"}
            statusTone="neutral"
            detail={`Baseline ${g.baseline} · Target ${g.target}${g.target < g.baseline ? " · Lower is better" : ""}`}
            trailing={`${g.current} ${g.unit}`}
            onPress={() =>
              router.push({
                pathname: "/goals/[id]",
                params: { company: w.company, id: g.id },
              })
            }
          />
        )}
      />
      {creating && (
        <GoalMetadataForm
          ready
          onClose={() => {
            setCreating(false);
            q.retry();
          }}
        />
      )}
    </Page>
  );
}
