// M11-T09.1: the checks in front of People and of one person, as PeopleRoute makes them for the old pages.
import { Redirect, useLocalSearchParams } from "expo-router";
import { Fragment, useState, type ReactNode } from "react";
import { Loading } from "../../ui/Loading";
import { useWorkspace } from "../shell/WorkspaceProvider";

export type PeopleGateProps = { children: (id: string) => ReactNode };

export function PeopleGate({ children }: PeopleGateProps) {
  const w = useWorkspace();
  const { id = "", company } = useLocalSearchParams<{ id?: string; company?: string }>();
  const me = w.work?.me;
  const actor = me ? JSON.stringify([me.memberAccessEpoch, me.role, me.departmentId, me.managerId]) : "";
  // Another right starts the page again. A short time without data is no change
  const [known, setKnown] = useState(actor);
  if (actor && actor !== known) setKnown(actor);

  if (w.restoring && !w.session) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (company && company !== w.company) return <Redirect href="/(tabs)/work" />;
  return <Fragment key={[w.company, w.session.user.id, w.policyEpoch, known, id].join(":")}>{children(id)}</Fragment>;
}
