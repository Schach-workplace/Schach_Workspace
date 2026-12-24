// M11-T16.3: the words of an access review.
import type { AccessReviewView, ReviewDecision } from "../../../people";
import type { StatusName } from "../../../ui/StatusBox";

export const peopleCount = (count: number) => (count === 1 ? "1 person" : `${count} people`);

export const decisionWords: Record<ReviewDecision["action"], string> = {
  keep: "Keep the access",
  change: "Change the access",
  revoke_access: "Stop the access. The work stays with the person",
  departure_required: "Person leaves. Access stays until the work is handed over",
};

export const reviewStatus: Record<AccessReviewView["state"], StatusName> = {
  draft: "draft",
  completed: "completed",
  superseded: "outdated",
};
