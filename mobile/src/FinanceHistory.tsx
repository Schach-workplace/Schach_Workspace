import { useState } from "react";
import { Text, Box } from "./GluestackUI";
import { Action, Sheet } from "./ConnectUI";
import { EmptyState, RecordCard, SectionHeading, mobileUI } from "./MobileUI";
import { useExecutionRead } from "./execution";
import { ExecutionStatus } from "./ExecutionControls";
import { formatWorkDate } from "./workDates";
import { useWorkspace } from "./Workspace";
import { router } from "expo-router";

type Event = {
  id: string;
  entityId: string;
  entityType: string;
  departmentId: string;
  userId: string;
  action: string;
  detail: string;
  createdAt: string;
};

export default function FinanceHistory({ department, personal, onClose }: {
  department: string;
  personal: boolean;
  onClose: () => void;
}) {
  const w = useWorkspace();
  const query = useExecutionRead<{ financeEvents: Event[]; people: { id: string; name: string }[] }>("/finance/events");
  const [limit, setLimit] = useState(30);
  const expenses = new Map((w.work?.expenses ?? [])
    .filter(({ createdBy }) => !personal || createdBy === w.session?.user.id).map((expense) => [expense.id, expense]));
  const rows = (query.ready ? query.data?.financeEvents ?? [] : [])
    .filter((event) => (!department || event.departmentId === department) &&
      (!personal || (event.entityType === "expense" && expenses.has(event.entityId))));
  const names = new Map(query.data?.people.map(({ id, name }) => [id, name]) ?? []);
  return (
    <Sheet title="Finance history" onClose={onClose}>
      <SectionHeading title="Recent changes" description="Up to the latest 1,000 entries from your authorized workspace history." />
      <ExecutionStatus query={query} />
      {query.ready && !rows.length && <EmptyState title="No finance events in this view"
        description="New expense and budget updates will appear here." />}
      {rows.slice(0, limit).map((event) => {
        const expense = event.entityType === "expense" ? expenses.get(event.entityId) : undefined;
        const action = event.action.replaceAll("_", " ");
        const meta = `${formatWorkDate(event.createdAt, w.work?.company.timezone)} · ${names.get(event.userId) ?? "Workspace"}`;
        return expense ? (
          <RecordCard key={event.id} title={expense.title} status={action} reference={meta} detail={event.detail}
            label={`Open expense: ${expense.title}, ${action}`}
            onPress={() => {
              onClose();
              router.push({ pathname: "/expense/[id]", params: { company: w.company, id: expense.id } });
            }} />
        ) : (
          <Box key={event.id} style={mobileUI.surface}>
            <Text style={mobileUI.recordTitle}>{action}</Text>
            <Text style={mobileUI.secondary}>{meta}</Text>
            {!!event.detail && <Text style={mobileUI.secondary}>{event.detail}</Text>}
          </Box>
        );
      })}
      {rows.length > limit && <Action title="Show more finance events" onPress={() => setLimit(limit + 30)} />}
    </Sheet>
  );
}
