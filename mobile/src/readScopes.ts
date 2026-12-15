import { readDetailEvidence } from "../../shared/readDetailEvidence";
import {
  ATTENTION_EVENT_KINDS,
  FINANCE_EVENT_KINDS,
  FULL_RESYNC_EVENT_KINDS,
  WORK_EVENT_KINDS,
  requiresSafeResync,
  type CommunicationEventKind,
} from "../../shared/communication/events";

interface NativeReadProjection {
  readBasis?: string;
  me: { role: string; departmentId: string; managerId?: string; memberAccessEpoch?: number };
  tasks: unknown[];
  expenses: unknown[];
}
export function sameNativeReadBasis(
  previous: NativeReadProjection | null,
  next: NativeReadProjection,
): boolean {
  return (
    !!previous &&
    previous.readBasis === next.readBasis &&
    previous.me.role === next.me.role &&
    previous.me.departmentId === next.me.departmentId &&
    previous.me.managerId === next.me.managerId &&
    previous.me.memberAccessEpoch === next.me.memberAccessEpoch
  );
}
export function confirmedNativeWork<T extends NativeReadProjection>(
  previous: T | null,
  bootstrap: T,
): T {
  return {
    ...bootstrap,
    tasks: sameNativeReadBasis(previous, bootstrap) ? previous!.tasks : [],
    expenses: sameNativeReadBasis(previous, bootstrap)
      ? previous!.expenses
      : [],
  };
}
export async function readWorkPages<T>(
  read: <R>(path: string) => Promise<R>,
  company: string,
  key: string,
): Promise<T[]> {
  const rows: T[] = [];
  let cursor = "";
  const seen = new Set<string>();
  do {
    const params = new URLSearchParams({ limit: "100" });
    if (cursor) params.set("cursor", cursor);
    const page = await read<Record<string, unknown>>(
      `/companies/${encodeURIComponent(company)}/${key}?${params}`,
    );
    rows.push(...(page[key] as T[]));
    if (!page.hasMore) return rows;
    cursor = page.cursor as string;
    if (!cursor || seen.has(cursor)) throw Error("Invalid work page cursor.");
    seen.add(cursor);
  } while (true);
}
export function nativeEventScope(
  kind: string,
): "tasks" | "finance" | "attention" | "all" | "" {
  if (WORK_EVENT_KINDS.includes(kind as CommunicationEventKind)) return "tasks";
  if (ATTENTION_EVENT_KINDS.includes(kind as CommunicationEventKind)) return "attention";
  if (FINANCE_EVENT_KINDS.includes(kind as CommunicationEventKind)) return "finance";
  // Access changes and kinds this build does not recognise resync everything.
  if (FULL_RESYNC_EVENT_KINDS.includes(kind) || requiresSafeResync(kind)) return "all";
  return "";
}
export async function readNativeDetail<T>(
  read: <R>(path: string) => Promise<R>,
  path: string,
  key: "task" | "expense",
): Promise<T> {
  return readDetailEvidence<T>(read, path, key);
}
