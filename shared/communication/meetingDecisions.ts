/** Runs a bounded number of lobby writes. The same person cannot have two pending decisions. */
function createMeetingDecisionQueue(onChange: (pending: ReadonlySet<string>) => void, concurrency = 4) {
  const pending = new Set<string>();
  const waiting: (() => Promise<void>)[] = [];
  let running = 0;

  function drain() {
    while (running < concurrency && waiting.length) {
      const next = waiting.shift()!;
      running++;
      void next().finally(() => {
        running--;
        drain();
      });
    }
  }

  return {
    run(key: string, send: () => Promise<void>): Promise<boolean> {
      if (pending.has(key)) return Promise.resolve(false);
      pending.add(key);
      onChange(new Set(pending));
      return new Promise((resolve, reject) => {
        const finish = () => {
          pending.delete(key);
          onChange(new Set(pending));
        };
        waiting.push(async () => {
          try {
            await send();
            resolve(true);
          } catch (error) {
            reject(error);
          } finally {
            finish();
          }
        });
        drain();
      });
    },
  };
}

type DecisionSnapshot = {
  pending: ReadonlySet<string>;
  failures: ReadonlyMap<string, string>;
};

// Owned by the client session, so a panel can close while a definite click
// waits behind other decisions. The caller fences writes using its account.
export function createMeetingDecisionStore() {
  const listeners = new Set<() => void>();
  let snapshot: DecisionSnapshot = { pending: new Set(), failures: new Map() };
  function update(next: DecisionSnapshot) {
    snapshot = next;
    for (const listener of listeners) listener();
  }
  const queue = createMeetingDecisionQueue((pending) => update({ ...snapshot, pending }));

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => snapshot,
    run(scope: string, id: string, current: () => boolean, send: () => Promise<void>) {
      const key = scope + id;
      let saved = false;
      return queue.run(key, async () => {
        if (snapshot.failures.has(key)) {
          const failures = new Map(snapshot.failures);
          failures.delete(key);
          update({ ...snapshot, failures });
        }
        try {
          if (!current()) throw new Error("Your access changed before the decision was sent. Refresh the lobby.");
          await send();
          saved = true;
        } catch (error) {
          const failures = new Map(snapshot.failures);
          failures.set(key, (error instanceof Error && error.message) || "The decision could not be confirmed. Refresh the lobby.");
          // Bound retained notices across closed panels.
          if (failures.size > 256) failures.delete(failures.keys().next().value!);
          update({ ...snapshot, failures });
        }
      }).then((accepted) => accepted && saved);
    },
  };
}

export function meetingDecisionScope(identity: readonly unknown[]): string {
  return JSON.stringify(identity) + ":";
}

export function decisionsForScope(snapshot: DecisionSnapshot, scope: string) {
  const pending = new Set<string>();
  const errors: Record<string, string> = Object.create(null);
  for (const key of snapshot.pending) if (key.startsWith(scope)) pending.add(key.slice(scope.length));
  for (const [key, message] of snapshot.failures) if (key.startsWith(scope)) errors[key.slice(scope.length)] = message;
  return { pending, errors };
}

export async function withinMeetingDecisionDeadline<T>(send: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    return await send(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
