import { isIntelligenceRawExpiry } from "../../shared/intelligence/rawExpiry";
import { mergeExecutionPage } from "../../shared/business/pagination";
import { useRamInput } from "./ramInput";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { client, NativeApiError } from "./client";
import { useWorkspace } from "./features/shell/WorkspaceProvider";
import { useFeedback } from "./feedback";
import { watchOwnStep } from "./ownRightsStep";
import {
  useBusinessAttempt,
  beginAttempt,
  businessKey,
  markAttemptCommitted,
  retireAttempt,
  clearAttemptScope,
  clearAttemptsForSource,
  businessAttemptGeneration,
  canonicalBusinessTarget,
  sameBusinessActorBasis,
  readAttempt,
} from "./businessAttempts";
import {
  readDraft,
  clearDraft,
  clearConversationDrafts,
  clearFormPrefix,
} from "./conversationDrafts";
export * from "../../shared/business/types";
export function useExecutionRead<T>(
  path: string,
  enabled = true,
  body?: unknown,
  {
    paginate = true,
    refreshOnWorkspaceUpdate = true,
    readVersion = "",
    // false: nothing is shown while the server checks the access again (a fixed copy of a report)
    keepWhileReading = true,
  } = {},
) {
  const w = useWorkspace();
  const [epoch, setEpoch] = useState(0);
  const bodyKey = JSON.stringify(body);
  const workspaceRead = refreshOnWorkspaceUpdate ? w.work : !!w.work;
  // Who reads what, and with which rights. When this changes, nothing of before may stay.
  const counts = [
    w.recordEpoch,
    refreshOnWorkspaceUpdate ? w.attentionEpoch : "",
    refreshOnWorkspaceUpdate ? w.executionEpoch : "",
  ].join(":");
  const access = [
    keepWhileReading ? "" : counts,
    client.endpoint,
    client.generation,
    w.company,
    w.session?.user.id,
    w.work?.readBasis,
    w.policyEpoch,
    w.foreground,
    path,
    bodyKey,
    readVersion,
    epoch,
    enabled,
  ].join(":");
  // The company is read again every 15 seconds. Then the answer of before stays until the new one is here. Without that
  // every page was empty for a moment, and an open list on it closed by itself.
  const scope = [access, counts].join(":");
  const [loaded, setLoaded] = useState<{
    access: string;
    data?: T;
    error?: string;
    denied?: boolean;
    rawExpired?: boolean;
  }>();
  // Returning to the same foreground scope must not revive its previous read.
  const [previousScope, setPreviousScope] = useState(scope);
  if (previousScope !== scope) {
    setPreviousScope(scope);
    setLoaded((old) => (old?.access === access && old.data !== undefined ? old : undefined));
  }
  useEffect(() => {
    let alive = true;
    const generation = client.generation;
    if (!enabled || !w.foreground || !workspaceRead) return;
    (async () => {
      try {
        let data =
          bodyKey === undefined
            ? await client.request<T>(`/companies/${w.company}${path}`)
            : await client.request<T>(
                `/companies/${w.company}${path}`,
                "POST",
                JSON.parse(bodyKey),
              );
        if (
          paginate &&
          data &&
          typeof data === "object" &&
          ("nextCursor" in data || "cursor" in data)
        ) {
          let cursor =
            (data as { nextCursor?: string; cursor?: string }).nextCursor ??
            (data as { cursor?: string }).cursor;
          const seen = new Set<string>();
          while (cursor && !seen.has(cursor)) {
            if (!alive || generation !== client.generation) return;
            seen.add(cursor);
            const next = await client.request<T>(
              `/companies/${w.company}${path}${path.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(cursor)}`,
            );
            mergeExecutionPage(
              data as Record<string, unknown>,
              next as Record<string, unknown>,
            );
            cursor =
              (next as { nextCursor?: string; cursor?: string }).nextCursor ??
              (next as { cursor?: string }).cursor;
          }
        }
        if (alive && generation === client.generation)
          setLoaded({ access, data });
      } catch (e) {
        const rawExpired =
          e instanceof NativeApiError &&
          isIntelligenceRawExpiry(
            `/companies/${w.company}${path}`,
            bodyKey === undefined ? "GET" : "POST",
            e.status,
            e.code,
          );
        if (
          alive &&
          generation === client.generation &&
          e instanceof NativeApiError &&
          ([401, 403, 404].includes(e.status) ||
            ((path.startsWith("/reports/") || path.includes("/evidence-")) &&
              e.status === 409 &&
              e.code === "access_changed"))
        ) {
          if (!rawExpired)
            clearAttemptsForSource(
              client.endpoint,
              w.company,
              w.session?.user.id ?? "",
              path.includes("/evidence-preview?") ? path : path.split("?")[0],
            );
          const knowledge = path.match(/^\/knowledge\/([^/?]+)$/);
          if (knowledge)
            clearFormPrefix(
              w.company,
              w.session?.user.id ?? "",
              "$knowledge:" + knowledge[1] + ":",
            );
          const growth = path.match(/^\/growth\/plans\/([^/?]+)$/);
          if (growth)
            clearFormPrefix(
              w.company,
              w.session?.user.id ?? "",
              "$growth:" + growth[1] + ":",
            );
          const goal = path.match(/^\/goals\/([^/?]+)$/);
          if (goal)
            for (const prefix of [
              "$goal-measure:" + goal[1] + ":",
              "$goal-metadata:" + goal[1],
              "$goal-reminder:" + goal[1],
            ])
              clearFormPrefix(w.company, w.session?.user.id ?? "", prefix);
          const finance = path.match(
            /^\/finance\/(receipt-extractions|intakes|duplicate-candidates|statement-previews)\/([^/?]+)/,
          );
          if (finance) {
            const family = finance[1],
              id = finance[2];
            for (const form of family === "receipt-extractions"
              ? ["$receipt-review:", "$receipt-accept:"]
              : family === "intakes"
                ? ["$intake:", "$statement-map:"]
                : family === "duplicate-candidates"
                  ? ["$duplicate:"]
                  : ["$statement-map:"])
              clearConversationDrafts(
                w.company,
                w.session?.user.id ?? "",
                form + id,
              );
          }
          const project = path.match(/^\/projects\/([^/?]+)$/);
          const milestone = path.match(/^\/project-milestones\/([^/?]+)$/);
          if (project) {
            clearConversationDrafts(
              w.company,
              w.session?.user.id ?? "",
              "$milestone:" + project[1],
            );
            clearConversationDrafts(
              w.company,
              w.session?.user.id ?? "",
              "$project:" + project[1],
            );
          }
          if (milestone)
            clearConversationDrafts(
              w.company,
              w.session?.user.id ?? "",
              "$milestone:" + milestone[1],
            );
        }
        const noAnswer = e instanceof NativeApiError && e.status === 0;
        if (alive && generation === client.generation)
          setLoaded((old) => (noAnswer && old?.access === access && old.data !== undefined ? old : {
            access,
            rawExpired,
            error:
              e instanceof NativeApiError
                ? e.message
                : "Unable to load current access. Retry when connected.",
            denied:
              e instanceof NativeApiError &&
              ([401, 403, 404].includes(e.status) ||
                ((path.startsWith("/reports/") ||
                  path.includes("/evidence-")) &&
                  e.status === 409 &&
                  e.code === "access_changed")),
          }));
      }
    })();
    return () => {
      alive = false;
    };
  }, [
    access,
    scope,
    bodyKey,
    w.company,
    w.foreground,
    workspaceRead,
    w.session?.user.id,
    enabled,
    path,
    paginate,
  ]);
  const denied = loaded?.access === access && loaded.denied;
  useEffect(() => {
    if (denied && !loaded?.rawExpired)
      clearAttemptsForSource(
        client.endpoint,
        w.company,
        w.session?.user.id ?? "",
        path.startsWith("/reports/") ? path.split("/rows")[0] : path,
      );
  }, [denied, loaded?.rawExpired, path, w.company, w.session?.user.id]);
  const current =
    enabled && w.foreground && !!w.work && loaded?.access === access;
  return {
    data: current ? loaded.data : undefined,
    error: current ? loaded.error : undefined,
    denied: current && loaded.denied,
    ready: current && !loaded.error,
    loading: enabled && w.foreground && !current,
    retry: () => setEpoch((e) => e + 1),
  };
}
export function useExecutionMutation(formId: string, sources: string[] = []) {
  const w = useWorkspace();
  const feedback = useFeedback();
  const business = useBusinessAttempt<Record<string, unknown>>(formId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const alive = useRef(true);
  const scope = JSON.stringify(business.scope);
  const current = useRef(scope);
  useLayoutEffect(() => {
    current.current = scope;
  }, [scope]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function execute<T = Record<string, unknown>>(
    path: string,
    payload: Record<string, unknown>,
    method: "POST" | "PATCH" = "POST",
    onCommitted?: (result: T) => void,
  ): Promise<T> {
    if (pending.current || !w.foreground || !w.work)
      throw Error("Open the current company before submitting.");
    pending.current = true;
    setBusy(true);
    setError("");
    const captured = scope;
    const generation = client.generation;
    const hardGeneration = businessAttemptGeneration();
    const currentACK = () =>
      generation === client.generation &&
      current.current === captured &&
      businessAttemptGeneration() === hardGeneration;
    try {
      // Project and expense draft edits use version checks without a retry envelope.
      const keyed = !(method === "PATCH" && /^\/(projects|expenses)\/[^/]+$/.test(path));
      const existing = readAttempt<Record<string, unknown>>(business.scope);
      if (
        existing?.actorBasis &&
        !sameBusinessActorBasis(existing.actorBasis, w.work.me)
      )
        throw Error("Restore current company authority before retrying.");
      const target = existing?.target ?? {
        path,
        method,
        ...(canonicalBusinessTarget(path, method)
          ? { canonical: true as const }
          : {}),
        ...(sources.length ? { sources } : {}),
      };
      if (target.path !== path || target.method !== method)
        throw Error("Retry the original submitted target.");
      const attempt = keyed
        ? beginAttempt(
            business.scope,
            existing?.payload ?? payload,
            businessKey(),
            target,
            w.work.me,
          )
        : undefined;
      const result = await watchOwnStep(
        `${w.company}:${w.session?.user.id}`,
        path,
        w.work.me.companyPermissionEpoch,
        client.request<T>(
          `/companies/${w.company}${path}`,
          method,
          attempt ? { ...attempt.payload, retryKey: attempt.retryKey } : payload,
        ),
      );
      if (!currentACK())
        throw Error("Access changed. Open the current workspace.");
      const r = result as { id?: string; ids?: string[] };
      if (attempt) {
        if (
          !markAttemptCommitted(business.scope, attempt.retryKey, {
            ids: r.ids ?? (r.id ? [r.id] : []),
          })
        )
          throw Error(
            "This submission no longer belongs to the current workspace.",
          );
        retireAttempt(business.scope, attempt.retryKey);
      }
      onCommitted?.(result);
      if (!path.endsWith("/preview")) {
        try {
          await w.refresh(
            path.startsWith("/finance") ||
              path.startsWith("/expenses") ||
              path.startsWith("/expense-receipts")
              ? "finance"
              : path.includes("task")
                ? "tasks"
                : "attention",
          );
        } catch {
          if (alive.current && currentACK()) {
            const message = "Saved. Refresh to inspect the current result.";
            setError(message);
            feedback(message, "warning");
          }
        }
      }
      if (!currentACK())
        throw Error("Access changed. Open the current workspace.");
      return result;
    } catch (e) {
      const versionConflict =
        e instanceof NativeApiError &&
        e.status === 409 &&
        e.code === "version_conflict";
      // Read before clearing: clearing bumps the hard generation.
      const acknowledged = currentACK();
      if (
        acknowledged &&
        e instanceof NativeApiError &&
        ([401, 403, 404].includes(e.status) ||
          (e.status === 409 && e.code === "access_changed") ||
          versionConflict)
      )
        clearAttemptScope(business.scope);
      // A version conflict proves nothing committed under this retry key;
      // reload so the next submission starts from the current version.
      if (versionConflict && acknowledged)
        void w
          .refresh(path.includes("task") ? "tasks" : "attention")
          .catch(() => {});
      if (alive.current && current.current === captured) {
        const message = versionConflict
            ? "Someone else changed this since you opened it. The latest version is loading; review it and submit again."
            : e instanceof NativeApiError
              ? e.message
              : method === "PATCH" && /^\/(projects|expenses)\/[^/]+$/.test(path)
                ? "Result unknown. Close and inspect the saved record before trying again."
                : "The result is unknown. Retry this same submission when connected.";
        setError(message);
        if (acknowledged)
          feedback(
            message,
            versionConflict || !(e instanceof NativeApiError) || e.status === 0
              ? "warning"
              : "error",
          );
      }
      throw e;
    } finally {
      pending.current = false;
      if (alive.current && current.current === captured) setBusy(false);
    }
  }
  return {
    ...business,
    busy,
    error,
    execute,
    abandon: () => clearAttemptScope(business.scope),
  };
}
/** Async authored previews may commit state only while this exact source is current. */
export function useExecutionGuard(identity: string) {
  const w = useWorkspace();
  const scope = [
    client.endpoint,
    client.generation,
    w.company,
    w.session?.user.id,
    w.foreground,
    w.work?.readBasis,
    w.policyEpoch,
    identity,
  ].join(":");
  const current = useRef(scope);
  useLayoutEffect(() => {
    current.current = scope;
  }, [scope]);
  useEffect(
    () => () => {
      current.current = "";
    },
    [],
  );
  return () => {
    const captured = scope;
    return () => current.current === captured;
  };
}
export function useAuthoredRetirement(form: string) {
  const w = useWorkspace();
  const scope = {
    serverOrigin: client.endpoint,
    companyId: w.company,
    userId: w.session?.user.id ?? "",
    conversationId: form,
  };
  return (submitted: Record<string, unknown>) => {
    for (const [field, value] of Object.entries(submitted)) {
      const key = { ...scope, threadRootId: "input:" + field };
      const body = readDraft(key).body;
      if (body && body === JSON.stringify(value)) clearDraft(key);
    }
  };
}
export function useExecutionBasis<T>(form: string, initial: T) {
  const [basis, remember] = useRamInput(form, "expectedBasis", initial);
  return { basis, freeze: () => remember(basis) };
}
