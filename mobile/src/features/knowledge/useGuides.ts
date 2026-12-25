// M11-T28.1: reading guides, finding one and sharing one as a file.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { knowledgeMarkdown } from "../../../../shared/knowledge/drafts";
import type {
  KnowledgeArticle,
  KnowledgeDetail,
  KnowledgeList,
  KnowledgePilot,
} from "../../../../shared/knowledge/types";
import { client } from "../../client";
import { useExecutionGuard, useExecutionRead } from "../../execution";
import { shareDocument } from "../../shareDocument";
// Not from WorkspaceProvider: the old page and execution.ts use this name for the same data
import { useWorkspace } from "../shell/WorkspaceProvider";

const READ_AGAIN_MS = 15000;

/** denied: it is gone, or this person may not read it. */
export type ReadStatus = "loading" | "ready" | "failed" | "denied";

type ReadingOptions = {
  active?: boolean; // the page is open. In the background nothing is read, and what was read stays
  onMissed?: (tryAgain: () => void) => void; // the person asked for the newest state and did not get it
};

/**
 * Reads again every 15 seconds. useExecutionRead gives nothing while it reads, so the last answer stays here for as
 * long as company, person and rights are the same. It goes away at once when the server refuses.
 */
function useReading<T>(path: string, { active = true, onMissed }: ReadingOptions) {
  const w = useWorkspace();
  const read = useExecutionRead<T>(path, active);
  const { data, ready, denied, error, loading, retry } = read;
  const key = [w.company, w.session?.user.id, w.policyEpoch, w.work?.readBasis, path].join(":");
  const [kept, setKept] = useState<{ key: string; data: T }>();
  const [problem, setProblem] = useState<{ key: string; error: string; denied: boolean }>();
  const [asked, setAsked] = useState(false);
  const [missed, setMissed] = useState(0);

  const known = kept?.key === key ? kept.data : undefined;
  if (ready && data !== undefined) {
    if (known !== data) setKept({ key, data });
    if (problem) setProblem(undefined);
  } else if (error) {
    if (problem?.key !== key || problem.error !== error || problem.denied !== !!denied)
      setProblem({ key, error, denied: !!denied });
    if (denied && kept) setKept(undefined);
  }
  if (asked && !loading) {
    setAsked(false);
    if (error && !denied && known !== undefined) setMissed(missed + 1);
  }

  const again = useEffectEvent(() => retry());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => again(), READ_AGAIN_MS);
    return () => clearInterval(timer);
  }, [active]);

  const refresh = () => {
    setProblem(undefined);
    setAsked(true);
    retry();
  };
  const tell = useEffectEvent(() => onMissed?.(refresh));
  useEffect(() => {
    if (missed) tell();
  }, [missed]);

  const now = problem?.key === key ? problem : undefined;
  const shown = ready ? data : denied || now?.denied ? undefined : known;
  const status: ReadStatus = shown !== undefined ? "ready" : now ? (now.denied ? "denied" : "failed") : "loading";
  return { read, shown, status, refreshing: asked && loading, refresh };
}

/**
 * All guides that this person may read. The server leaves out archived ones and those after their check date.
 *
 * @param mine the guides that this person writes or checks, also archived ones and those after their check date. An
 * older server does not know this and sends all of them, so look at the writer and the reviewer too
 */
export function useGuides({ query = "", mine = false, ...options }: ReadingOptions & { query?: string; mine?: boolean } = {}) {
  return useReading<KnowledgeList>("/knowledge?" + new URLSearchParams({ query }) + (mine ? "&mine=true" : ""), options);
}

export function useGuide(id: string, options: ReadingOptions = {}) {
  return useReading<KnowledgeDetail>("/knowledge/" + encodeURIComponent(id), options);
}

export const isMyGuide = ({ ownerId, reviewerId }: KnowledgeArticle, me: string) => ownerId === me || reviewerId === me;

/** The same rules as knowledgeList in backend/platform/knowledge.go: a guide for all areas is in each of them. */
export function matchingGuides(guides: readonly KnowledgeArticle[], area: KnowledgePilot, words: string) {
  const wanted = words.trim().toLowerCase();
  return guides.filter(
    ({ pilot, title, body }) =>
      (area === "all" || pilot === area || pilot === "all") && `${title}\n${body}`.toLowerCase().includes(wanted),
  );
}

export const GUIDE_FILE = {
  name: "workspace-guidance.md",
  options: { mimeType: "text/markdown", UTI: "public.plain-text", dialogTitle: "Share reviewed guidance" },
};

/** Without error and changed: it stopped because the access changed, or a file is on its way already. */
export type ShareGuideResult = { shared: true } | { shared: false; changed?: boolean; error?: unknown };

/** "Share as a file". Only the version that the person has read goes out, and only while they may still read it. */
export function useShareGuide() {
  const { company } = useWorkspace();
  const guard = useExecutionGuard("guide-file");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  async function share({ id, version }: Pick<KnowledgeArticle, "id" | "version">): Promise<ShareGuideResult> {
    if (pending.current) return { shared: false };
    pending.current = true;
    setBusy(true);
    const current = guard();
    try {
      const { article } = await client.request<KnowledgeDetail>(
        `/companies/${company}/knowledge/${encodeURIComponent(id)}`,
      );
      if (!current()) return { shared: false };
      if (article.version !== version) return { shared: false, changed: true };
      await shareDocument(GUIDE_FILE.name, knowledgeMarkdown(article), current, GUIDE_FILE.options);
      // The share page is another app, so the access is read again meanwhile. The file went out all the same
      return { shared: true };
    } catch (error) {
      return current() ? { shared: false, error } : { shared: false };
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { busy, share };
}
