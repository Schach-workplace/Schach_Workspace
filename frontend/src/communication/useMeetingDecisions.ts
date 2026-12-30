import { useSyncExternalStore } from 'react';
import { businessAttemptGeneration } from '../../../shared/business/attempts';
import { createMeetingDecisionStore, decisionsForScope, meetingDecisionScope } from '../../../shared/communication/meetingDecisions';

const store = createMeetingDecisionStore();
function warnOnClose(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = '';
}
if (typeof window !== 'undefined') {
  store.subscribe(() => {
    if (store.snapshot().pending.size) window.addEventListener('beforeunload', warnOnClose);
    else window.removeEventListener('beforeunload', warnOnClose);
  });
}

export function useMeetingDecisions(company: string, meeting: string, occurrence: string) {
  const generation = businessAttemptGeneration();
  const scope = meetingDecisionScope([generation, company, meeting, occurrence]);
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  return {
    ...decisionsForScope(snapshot, scope),
    run: (id: string, send: () => Promise<void>) =>
      store.run(scope, id, () => businessAttemptGeneration() === generation, send),
  };
}
