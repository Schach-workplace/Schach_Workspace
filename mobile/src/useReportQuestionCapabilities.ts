import { useEffect, useState } from "react";
import { client, companyNetworkMessage, NativeApiError } from "./client";
import { useWorkspace } from "./features/shell/WorkspaceProvider";
import type { ReportQuestionCapabilities } from "./reportQuestions";

export function useReportQuestionCapabilities(enabled = true) {
  const w = useWorkspace();
  const member = w.work?.me;
  const available = !!(
    enabled &&
    w.foreground &&
    w.work &&
    w.company &&
    w.session?.user.id
  );
  const [attempt, setAttempt] = useState(0);
  const scope = JSON.stringify([
    client.endpoint,
    client.generation,
    w.company,
    w.session?.user.id,
    w.work?.readBasis,
    member?.role,
    member?.departmentId,
    member?.membershipVersion,
    member?.memberAccessEpoch,
    member?.companyPermissionEpoch,
    w.policyEpoch,
    available,
    attempt,
  ]);
  const [loaded, setLoaded] = useState<{
    scope: string;
    data?: ReportQuestionCapabilities;
    error?: string;
  }>();
  const [previousScope, setPreviousScope] = useState(scope);
  if (previousScope !== scope) {
    setPreviousScope(scope);
    setLoaded(undefined);
  }
  useEffect(() => {
    if (!available) return;
    const job = new AbortController();
    const generation = client.generation;
    const current = () =>
      !job.signal.aborted && generation === client.generation;
    client
      .requestReportQuestion<ReportQuestionCapabilities>(
        w.company,
        "/reports/questions/capabilities",
        "GET",
        undefined,
        job.signal,
      )
      .then((data) => {
        if (current()) setLoaded({ scope, data });
      })
      .catch((error: unknown) => {
        if (!current()) return;
        const apiError = error instanceof NativeApiError ? error : undefined;
        setLoaded({
          scope,
          error: apiError?.code === "network"
            ? companyNetworkMessage
            : apiError && [401, 403, 404].includes(apiError.status)
              ? "This feature is unavailable in your workspace."
              : "Could not check availability. Try again.",
        });
      });
    return () => job.abort();
  }, [available, scope, w.company]);

  const result = available && loaded?.scope === scope ? loaded : undefined;
  return {
    capabilities: result?.data,
    scope,
    loading: available && !result,
    error:
      result?.error ??
      (result?.data?.enabled === false
        ? "This feature is unavailable in your workspace."
        : ""),
    retry: () => setAttempt((value) => value + 1),
  };
}
