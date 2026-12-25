// The check of the access got an answer, but not a good one. Without internet NeedsInternet stands here.
import { icons } from "../../ui/icons";
import { ScreenState } from "../../ui/ScreenState";
import type { AccessFailure } from "./useWorkspaceController";

type AccessFailedProps = { failure: AccessFailure; onRetry: () => void };

export function AccessFailed({ failure, onRetry }: AccessFailedProps) {
  const action = { label: "Try again", icon: icons.retry, onPress: onRetry };
  return failure === "denied" ? (
    <ScreenState
      icon={icons.notAllowed}
      title="You cannot open this"
      detail="Your access may have changed. Try again, or ask the person who manages the company."
      action={action}
    />
  ) : (
    <ScreenState
      icon={icons.failed}
      title="We could not load your work"
      detail="Try again in a moment."
      action={action}
    />
  );
}
