// No drawing: follows the rows of Inbox
// M5-T02.3 (G-INBOX-C08): open blockers of one task, inside the sheet with its dependencies.
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { AttentionView } from "../../../../shared/attention/types";
import { client } from "../../client";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { Meta } from "../../ui/Meta";
import { Notice } from "../../ui/Notice";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";
import { useClock } from "../home/useClock";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { accessLost } from "../tasks/taskErrors";
import type { InboxLine } from "./inboxModel";
import { InboxItemSheet } from "./InboxItemSheet";

type Blocker = Pick<AttentionView, "id" | "title" | "ownerName">;

async function openBlockers(company: string, task: string): Promise<Blocker[]> {
  const found = new Map<string, Blocker>();
  let after = "";
  for (;;) {
    const query = new URLSearchParams({
      state: "open", decisionsOnly: "false", limit: "100", sourceKind: "task", sourceId: task, kind: "blocker",
    });
    if (after) query.set("cursor", after);
    const page = await client.request<{ items?: Blocker[] | null; hasMore?: boolean; cursor?: string }>(
      `/companies/${encodeURIComponent(company)}/attention?${query}`,
    );
    for (const one of page.items ?? []) found.set(one.id, one);
    if (!page.hasMore) return [...found.values()];
    // The same place again would never end
    if (!page.cursor || page.cursor === after) throw new Error("Invalid attention cursor.");
    after = page.cursor;
  }
}

const linesOf = ({ ownerName }: Blocker): InboxLine[] => [
  { icon: "tasks", text: "Blocked, still yours to solve" },
  ...(ownerName.trim() ? [{ icon: "person" as const, text: ownerName.trim() }] : []),
];

export function TaskBlockers({ taskId }: { taskId: string }) {
  const { company, session, policyEpoch } = useWorkspace();
  // Another task, company, person or right: nothing of before stays
  return <Blockers key={`${company}:${session?.user.id}:${policyEpoch}:${taskId}`} taskId={taskId} />;
}

function Blockers({ taskId }: { taskId: string }) {
  const { company, attentionEpoch } = useWorkspace();
  const now = useClock(true);
  const [tries, setTries] = useState(0);
  const [rows, setRows] = useState<Blocker[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState<Blocker | null>(null);

  useEffect(() => {
    let active = true;
    const generation = client.generation;
    openBlockers(company, taskId).then(
      (found) => {
        if (!active) return;
        const same = generation === client.generation;
        if (same) setRows(found);
        setFailed(!same);
      },
      (error: unknown) => {
        if (!active) return;
        if (accessLost(error)) setRows(null);
        setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [company, taskId, attentionEpoch, tries]);
  const again = () => setTries((count) => count + 1);

  return (
    <View>
      <SectionTitle title="Task blockers" />
      {failed ? (
        <View style={styles.notice}>
          <Notice
            kind="red"
            text="Open blockers could not be loaded."
            action={{ label: "Try again", spokenLabel: "Load open blockers again", onPress: again }}
          />
        </View>
      ) : !rows ? (
        <Loading label="Loading open blockers" />
      ) : null}
      {rows && !rows.length && !failed ? <Text style={styles.none}>No open blockers</Text> : null}
      {rows?.map((one, i) => (
        <ListRow
          key={one.id}
          first={!i}
          title={one.title}
          lead={<IconBox icon={icons.blocked} of="red" />}
          second={linesOf(one).map(({ icon, text: words }) => (
            <Meta key={icon} icon={icons[icon]}>
              {words}
            </Meta>
          ))}
          spokenLabel={[one.title, ...linesOf(one).map(({ text: words }) => words)].join(", ")}
          end={
            <TextButton
              label=""
              icon={icons.moreActions}
              spokenLabel={`More for ${one.title}`}
              onPress={() => setMore(one)}
              testID="task-blocker-more"
            />
          }
          testID="task-blocker"
        />
      ))}
      {more ? (
        <InboxItemSheet
          key={more.id}
          item={{ id: more.id, title: more.title, lines: linesOf(more) }}
          now={now}
          onClose={() => setMore(null)}
          onChanged={again}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { paddingVertical: space.sm, paddingHorizontal: space.lg },
  none: { ...text.note, color: color.sub, paddingHorizontal: space.lg },
});
