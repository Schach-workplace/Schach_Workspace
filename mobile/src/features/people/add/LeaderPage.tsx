// M11-T12 to T15: the gate of the pages that only the company leaders open. While the access is checked again, the last
// answer stays, so that the typed words and the keyboard stay too.
import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { isLeader } from "../../../invitationRules";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { ScreenState } from "../../../ui/ScreenState";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { WorkData } from "../../shell/workspaceTypes";

export type LeaderPageProps = {
  page: string;
  title: string;
  offlineTitle: string;
  children: (work: WorkData) => ReactNode;
};

export function LeaderPage({ page, title, offlineTitle, children }: LeaderPageProps) {
  const { company, work } = useWorkspace();
  const [known, setKnown] = useState<{ company: string; work: WorkData } | null>(null);
  if (work && (known?.work !== work || known.company !== company)) setKnown({ company, work });
  const last = work ?? (known?.company === company ? known.work : null);

  if (last && isLeader(last.me.role)) return children(last);
  return (
    <PageFrame page={page} title={title} offlineTitle={offlineTitle}>
      {last ? (
        <ScreenState
          icon={icons.lock}
          title="Only the company leaders can open this"
          detail="Ask a founder, the CEO or a company admin."
          action={{
            label: "Back to People",
            onPress: () => router.dismissTo({ pathname: "/people", params: { company } }),
          }}
        />
      ) : (
        <Loading label="Checking your access" />
      )}
    </PageFrame>
  );
}
