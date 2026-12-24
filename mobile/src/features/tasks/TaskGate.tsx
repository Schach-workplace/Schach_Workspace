// The check in front of every page of a task: signed in, the right company, and the page is really open. A page in
// the background shows nothing private.
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Fragment, useCallback, useState, type ReactNode } from "react";
import { Loading } from "../../ui/Loading";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";

export type TaskGateProps = {
  page:
    | "/task/[id]"
    | "/task/edit"
    | "/task/activity"
    | "/task/proof"
    | "/task/review-list"
    | "/task/import"
    | "/task/templates";
  title: string; // while the access is checked
  children: (id: string) => ReactNode;
};

const TASKS = "/(tabs)/work";
/** Pages of the company, not of one task. */
const LISTS: readonly TaskGateProps["page"][] = ["/task/review-list", "/task/import", "/task/templates"];

export function TaskGate({ page, title, children }: TaskGateProps) {
  const w = useWorkspace();
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  const { id = "", company } = useLocalSearchParams<{ id?: string; company?: string }>();
  const list = LISTS.includes(page);
  if (!focused) return null;
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  // A link without a task, or of another company, opens the list of tasks
  if (!list && !id) return <Redirect href={TASKS} />;
  if (w.company !== company && !(list && company === undefined)) return <Redirect href={TASKS} />;
  if (!w.foreground || !w.work)
    return (
      <PageFrame page={page} id={id || undefined} title={title}>
        <Loading label="Checking your access" />
      </PageFrame>
    );
  return <Fragment key={`${w.company}:${w.session.user.id}:${w.policyEpoch}:${id}`}>{children(id)}</Fragment>;
}
