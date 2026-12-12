import {
  EmptyState,
  RecordCard,
  ScreenHeading,
  StatusNotice,
  mobileUI,
} from "./MobileUI";
import { useState } from "react";
import { FlatList, View } from "react-native";
import { router } from "expo-router";
import { backOrReplace } from "./backNavigation";
import { Page, useWorkspace } from "./Workspace";
import { Action, ui } from "./ConnectUI";
import { useExecutionRead } from "./execution";
import GoalMetadataForm from "./GoalMetadataForm";
import type { MeasuredGoal } from "../../shared/goals/types";
export default function GoalsScreen() {
  const w = useWorkspace();
  const q = useExecutionRead<{ goals: MeasuredGoal[] }>("/goals");
  const [creating, setCreating] = useState(false);
  return (
    <Page scroll={false} safeBottom>
      <View style={ui.row}>
        <Action title="‹ Back" onPress={() => backOrReplace("/(tabs)/more")} />
        {["founder", "ceo", "admin", "head", "manager"].includes(
          w.work?.me.role ?? "",
        ) && (
          <Action
            title="New measured goal"
            primary
            onPress={() => setCreating(true)}
          />
        )}
      </View>
      <ScreenHeading
        title="Measured outcomes"
        description="Track independently recorded results against a baseline and target."
      />
      <FlatList
        data={q.ready ? (q.data?.goals ?? []) : []}
        keyExtractor={(g) => g.id}
        contentContainerStyle={mobileUI.listContent}
        ListEmptyComponent={
          q.error ? (
            <StatusNotice
              tone="error"
              action={<Action title="Retry goals" onPress={() => q.retry()} />}
            >
              {q.error}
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
