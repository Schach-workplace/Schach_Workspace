import { useSyncExternalStore } from "react";
import { createMeetingDecisionStore, decisionsForScope, meetingDecisionScope } from "../../shared/communication/meetingDecisions";
import { client } from "./client";

const store = createMeetingDecisionStore();

export function useMeetingDecisions(company: string, meeting: string, occurrence: string) {
  const { endpoint, userId, token } = client;
  const scope = meetingDecisionScope([endpoint, userId, company, meeting, occurrence]);
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  return {
    ...decisionsForScope(snapshot, scope),
    run: (id: string, send: () => Promise<void>) =>
      store.run(scope, id, () => client.endpoint === endpoint && client.userId === userId && client.token === token, send),
  };
}
