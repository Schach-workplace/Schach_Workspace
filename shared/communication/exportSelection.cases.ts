// Shared T011 cases registered by both the web and native test suites.
export function registerExportSelectionCases(
  it: any,
  expect: any,
  exportSelection: typeof import("./exportSelection"),
  reactions: typeof import("./reactions"),
) {
  const {
    EXPORT_SELECTION_LIMIT,
    toggleExportSelection,
    changedExportSelection,
    exportFingerprint,
    frozenExportRetryKey,
    exportRequestBody,
  } = exportSelection;
  const loaded = Array.from({ length: 125 }, (_, i) => ({ id: `m${i}`, revision: 1 + (i % 3) }));

  it("selects explicitly, records reviewed revisions and stops at 100 of 125", () => {
    let selection = {};
    let limited = false;
    for (const message of loaded) {
      ({ selection, limited } = toggleExportSelection(selection, message, true));
    }
    expect(EXPORT_SELECTION_LIMIT).toBe(100);
    expect(Object.keys(selection)).toHaveLength(100);
    expect(limited).toBe(true);
    expect(selection).toMatchObject({ m0: 1, m1: 2, m2: 3 });
    expect("m100" in selection).toBe(false);
    ({ selection, limited } = toggleExportSelection(selection, loaded[0], false));
    expect(Object.keys(selection)).toHaveLength(99);
    expect(limited).toBe(false);
    ({ selection } = toggleExportSelection(selection, { id: "gone", revision: 1, removed: true }, true));
    expect("gone" in selection).toBe(false);
  });

  it("reports selected messages that changed, were removed or are no longer loaded", () => {
    const selection = { a: 1, b: 2, c: 1 };
    expect(
      changedExportSelection(selection, [
        { id: "a", revision: 1 },
        { id: "b", revision: 3 },
      ]),
    ).toEqual(["b", "c"]);
    expect(changedExportSelection({ a: 1 }, [{ id: "a", revision: 1, removed: true }])).toEqual(["a"]);
    expect(changedExportSelection({ a: 1 }, [{ id: "a", revision: 1 }])).toEqual([]);
  });

  it("remembers the frozen retry key per conversation beyond one dialog", () => {
    const { recallExportRetryKey, rememberExportRetryKey } = exportSelection;
    const frozen = { key: "k1", fingerprint: exportFingerprint({ a: 1 }, "Audit") };
    expect(recallExportRetryKey("co:c1")).toBeNull();
    rememberExportRetryKey("co:c1", frozen);
    expect(recallExportRetryKey("co:c1")).toEqual(frozen);
    expect(recallExportRetryKey("co:c2")).toBeNull();
    expect(recallExportRetryKey("other:c1")).toBeNull();
    rememberExportRetryKey("co:c1", null);
    expect(recallExportRetryKey("co:c1")).toBeNull();
  });

  it("freezes one retry key per reviewed export until selection, revision or purpose changes", () => {
    let n = 0;
    const create = () => `key-${++n}`;
    const first = frozenExportRetryKey(null, exportFingerprint({ b: 1, a: 2 }, "Audit "), create);
    const retry = frozenExportRetryKey(first, exportFingerprint({ a: 2, b: 1 }, "Audit"), create);
    expect(retry.key).toBe(first.key);
    expect(frozenExportRetryKey(retry, exportFingerprint({ a: 3, b: 1 }, "Audit"), create).key).not.toBe(first.key);
    expect(frozenExportRetryKey(retry, exportFingerprint({ a: 2 }, "Audit"), create).key).not.toBe(first.key);
    expect(frozenExportRetryKey(retry, exportFingerprint({ a: 2, b: 1 }, "Other"), create).key).not.toBe(first.key);
  });

  it("builds a request with conversation order, the revision map and the frozen key", () => {
    expect(
      exportRequestBody({
        policyVersion: 4,
        loaded: [
          { id: "x", revision: 1 },
          { id: "y", revision: 2 },
          { id: "z", revision: 5 },
        ],
        selection: { z: 5, x: 1 },
        purpose: "  Legal hold ",
        retryKey: "key-1",
      }),
    ).toEqual({
      expectedPolicyVersion: 4,
      messageIds: ["x", "z"],
      messageRevisions: { x: 1, z: 5 },
      purpose: "Legal hold",
      acknowledgedIndependentCopy: true,
      retryKey: "key-1",
    });
    expect(exportSelection.INDEPENDENT_COPY_CONFIRMATION).toMatch(/independent copy/);
  });

  it("lists every supported reaction with counts and toggles selection off", () => {
    const { COMMUNICATION_REACTIONS, reactionSummaries, toggleReaction, reactionLabel, pinLabel } = reactions;
    const all = reactionSummaries([{ emoji: "🎉", count: 2, reacted: true }]);
    expect(all.map((r) => r.emoji)).toEqual(COMMUNICATION_REACTIONS.map((r) => r.emoji));
    expect(all).toHaveLength(7);
    expect(all.find((r) => r.emoji === "🎉")).toEqual({ emoji: "🎉", count: 2, reacted: true });
    const off = toggleReaction(all, "🎉").find((r) => r.emoji === "🎉")!;
    expect(off).toEqual({ emoji: "🎉", count: 1, reacted: false });
    expect(toggleReaction(all, "👍").find((r) => r.emoji === "👍")).toEqual({ emoji: "👍", count: 1, reacted: true });
    expect(reactionLabel({ emoji: "🎉", count: 2, reacted: true })).toBe(
      "Celebrate 🎉: 2 reactions, including yours. Remove your reaction.",
    );
    expect(reactionLabel({ emoji: "👍", count: 1, reacted: false })).toBe(
      "Thumbs up 👍: 1 reaction, you have not reacted. Add reaction.",
    );
    expect(pinLabel(true)).toMatch(/^Unpin message/);
    expect(pinLabel(false)).toMatch(/^Pin message/);
  });
}
