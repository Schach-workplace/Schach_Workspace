// The fixed copies that this phone opened since the app started, for one person in one company. The server has no list
// of older copies, so only these can be compared or asked about.
import type { HistoricalRequest, HistoricalSnapshot } from "../../../../shared/reports/types";
import { useRamInput } from "../../ramInput";

export type SeenCopy = { id: string; request: HistoricalRequest; generatedAt: string };

const MOST = 20;

const sameFilters = (a: HistoricalRequest, b: HistoricalRequest) =>
  a.reportZone === b.reportZone &&
  a.filters.ownerId === b.filters.ownerId &&
  a.filters.departmentId === b.filters.departmentId &&
  a.filters.projectId === b.filters.projectId;

/** Older copies of the same people, departments and projects: the server compares only those. */
export const olderCopies = (
  seen: readonly SeenCopy[],
  now: Pick<HistoricalSnapshot, "id" | "request" | "generatedAt">,
): SeenCopy[] =>
  seen
    .filter(
      (one) =>
        one.id !== now.id && sameFilters(one.request, now.request) && Date.parse(one.generatedAt) < Date.parse(now.generatedAt),
    )
    .sort((a, b) => Date.parse(b.generatedAt) - Date.parse(a.generatedAt));

export function useSeenCopies() {
  const [seen, setSeen] = useRamInput<SeenCopy[]>("$report-copies", "seen", []);
  return {
    seen,
    remember({ id, request, generatedAt }: SeenCopy) {
      if (!seen.some((one) => one.id === id)) setSeen([{ id, request, generatedAt }, ...seen].slice(0, MOST));
    },
    forget(id: string) {
      if (seen.some((one) => one.id === id)) setSeen(seen.filter((one) => one.id !== id));
    },
  };
}
