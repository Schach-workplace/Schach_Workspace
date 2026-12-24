import { icons } from "../../../ui/icons";
import { ScreenState } from "../../../ui/ScreenState";
import type { KnowledgeProblem } from "./useRoomKnowledge";

export type KnowledgeStateProps = {
  problem: KnowledgeProblem;
  what: string; // "The files", "The boards"
  onRetry: () => void;
};

const LOOK = {
  gone: { icon: icons.lock, title: "Not available any more" },
  denied: { icon: icons.lock, title: "Not available to you" },
  unsupported: { icon: icons.info, title: "Not available here" },
  offline: { icon: icons.offline, title: "No internet" },
  failed: { icon: icons.failed, title: "" },
};

// Why the files or the boards of a chat are not there, instead of the list
export function KnowledgeState({ problem, what, onRetry }: KnowledgeStateProps) {
  const { icon, title } = LOOK[problem.kind];
  const mayRetry = problem.kind === "offline" || problem.kind === "failed";
  return (
    <ScreenState
      icon={icon}
      title={title || `${what} did not load`}
      detail={problem.kind === "gone" ? "You are not in this chat any more, or it was removed." : problem.text}
      action={mayRetry ? { label: "Try again", icon: icons.retry, onPress: onRetry } : undefined}
    />
  );
}
