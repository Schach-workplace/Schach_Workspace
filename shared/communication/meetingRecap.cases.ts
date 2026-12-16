// Connect 2.0 T046: recap helpers. The web and mobile suites run these cases
// against the same implementation; the server side is covered by
// meeting_recap_test.go and the revocation matrix.
type MeetingRecap = typeof import("./meetingRecap");

const segment = (segmentId: string, startMs: number, extra = {}) => ({
  segmentId,
  revision: 1,
  textHash: "h_" + segmentId,
  speakerName: "Asha",
  startMs,
  endMs: startMs + 4000,
  text: "Text " + segmentId,
  ...extra,
});

/** A server draft with two actions; also used by the component tests. */
export const recapDraftAnswer = (extra: Record<string, unknown> = {}) => ({
  recap: {
    id: "rcp_1",
    state: "draft",
    mine: true,
    createdBy: "me",
    createdAt: "2026-12-17T10:00:00Z",
    sources: [segment("s1", 65000), segment("s2", 3725000)],
    eligibleUserIds: ["me", "asha"],
    draft: {
      basis: { jobId: "job", resultHash: "rh", sourceSetHash: "sh" },
      dropped: 1,
      summary: [{ text: "Plan agreed.", segmentIds: ["s1"], confidence: "uncertain" }],
      actionItems: [
        { title: "Send the plan", description: "To the client.", segmentIds: ["s1", "s2"], unresolved: ["owner"] },
        { title: "Book the venue", description: "", segmentIds: ["s2"], unresolved: ["owner"], ownerId: "asha" },
      ],
    },
    ...extra,
  },
});

export const recapApprovedAnswer = (task: Record<string, unknown> = { state: "none" }, extra: Record<string, unknown> = {}) => ({
  recap: {
    id: "rcp_1",
    state: "approved",
    mine: true,
    createdBy: "me",
    createdAt: "2026-12-17T10:00:00Z",
    sources: [segment("s1", 65000)],
    eligibleUserIds: ["me", "asha"],
    recipientIds: ["asha"],
    canCreateTasks: true,
    summary: [{ text: "Plan agreed.", segmentIds: ["s1"] }],
    items: [{ id: "rci_1", title: "Send the plan", description: "To the client.", segmentIds: ["s1"], ownerId: "asha", task }],
    ...extra,
  },
});

export const recapSourcesAnswer = (extra: Record<string, unknown> = {}) => ({
  available: true,
  canCreate: true,
  policyVersion: "local-selected-v1",
  notice: "Processed by the local model.",
  transcripts: [{ id: "cap_1", startedAt: "2026-12-17T09:00:00Z", complete: true }],
  transcriptId: "cap_1",
  complete: true,
  segments: [segment("s1", 65000, { selectable: true }), segment("s2", 70000, { selectable: true }), { segmentId: "s3", startMs: 80000, endMs: 81000, selectable: false, text: "withheld words" }],
  ...extra,
});

export function registerMeetingRecapCases(it: any, expect: any, m: MeetingRecap) {
  it("never takes an owner or a recipient from a draft", () => {
    const recap = m.parseRecap(recapDraftAnswer())!;
    expect(recap.draft!.actions.map((a: any) => a.ownerId)).toEqual(["", ""]);
    const review = m.startReview(recap);
    expect(review.recipientIds).toEqual([]);
    expect(m.reviewProblems(review)).toEqual(["Action item 1 needs an owner.", "Action item 2 needs an owner."]);
    review.actions.forEach((a: any) => (a.ownerId = "asha"));
    expect(m.reviewProblems(review)).toEqual([]);
    review.summary = [];
    expect(m.reviewProblems(review)).toEqual(["Keep at least one summary point."]);
  });

  it("approves exactly what was previewed, and only explicitly", () => {
    const recap = m.parseRecap(recapDraftAnswer())!;
    const review = m.startReview(recap);
    review.actions = [{ ...review.actions[0], title: " Send it ", ownerId: "asha", dueDate: "2026-12-20" }];
    review.recipientIds = ["me", "asha"];
    const preview: any = m.reviewBody(recap, review);
    expect(preview.approved).toBeUndefined();
    expect(preview.intelligenceBasis).toEqual({ jobId: "job", resultHash: "rh", sourceSetHash: "sh" });
    expect(preview.recipientIds).toEqual(["asha", "me"]);
    expect(preview.items).toEqual([{ title: "Send it", description: "To the client.", segmentIds: ["s1", "s2"], ownerId: "asha", dueDate: "2026-12-20" }]);
    const approval: any = m.reviewBody(recap, review, "hash");
    expect(approval.approved).toBe(true);
    expect(approval.intelligenceBasis.reviewHash).toBe("hash");
    expect({ ...approval, approved: undefined, intelligenceBasis: 0 }).toEqual({ ...preview, approved: undefined, intelligenceBasis: 0 });
  });

  it("keeps no text of a stale, discarded or unknown recap", () => {
    for (const state of ["stale", "discarded", "somethingNew"]) {
      const recap = m.parseRecap({ recap: { ...recapApprovedAnswer().recap, ...recapDraftAnswer().recap, state, staleReason: "source_corrected", tasks: [{ state: "available", id: "t", title: "Kept task", status: "todo" }] } })!;
      expect(recap.state).toBe(state === "discarded" ? "discarded" : "stale");
      expect(JSON.stringify({ ...recap, tasks: [] })).not.toContain("Plan");
      expect(recap.sources).toEqual([]);
      expect(recap.draft).toBeUndefined();
      expect(recap.tasks).toEqual([{ state: "available", id: "t", title: "Kept task", status: "todo" }]);
    }
    expect(m.recapReason("source_corrected")).toContain("corrected");
    expect(m.recapReason("nonsense", "Fallback")).toBe("Fallback");
  });

  it("selects exact revisions and drops withheld text", () => {
    const sources = m.parseRecapSources(recapSourcesAnswer());
    expect(sources.segments.map((s: any) => s.selectable)).toEqual([true, true, false]);
    expect(sources.segments[2].text).toBe("");
    expect(m.createRecapBody(sources, [sources.segments[1]], "key")).toEqual({
      retryKey: "key",
      transcriptId: "cap_1",
      segments: [{ segmentId: "s2", revision: 1, textHash: "h_s2" }],
      optIn: { accepted: true, policyVersion: "local-selected-v1" },
    });
    expect(m.parseRecapSources(null).available).toBe(false);
    expect(m.parseRecap({ recap: {} })).toBe(null);
    expect(m.parseRecapList({ recaps: [null, { id: "a", state: "draft" }] }).map((r: any) => r.id)).toEqual(["a"]);
  });

  it("labels citations with meeting times and encodes paths", () => {
    const recap = m.parseRecap(recapDraftAnswer())!;
    expect(m.citationLabel(["s1", "s2"], recap.sources)).toBe("Meeting time 1:05–1:09, 1:02:05–1:02:09");
    expect(m.citationLabel(["gone"], recap.sources)).toBe("No source");
    expect(m.recapSourcesPath("c/1", "t 1", 500)).toBe("/calls/c%2F1/recap-sources?transcript=t%201&offset=500");
    expect(m.recapTaskPath("c", "r", "i", true)).toBe("/calls/c/recaps/r/items/i/task-preview");
    expect(m.recapPath("c", "r", "approve")).toBe("/calls/c/recaps/r/approve");
  });

  it("shows a task link only when the server says it is available", () => {
    const of = (task: Record<string, unknown>) => m.parseRecap(recapApprovedAnswer(task))!.items[0].task;
    expect(of({ state: "none" })).toEqual({ state: "none" });
    expect(of({ state: "available", id: "t", title: "T", status: "todo" })).toEqual({ state: "available", id: "t", title: "T", status: "todo" });
    expect(of({ state: "unavailable", id: "leak", title: "Leak" })).toEqual({ state: "unavailable" });
    expect(of({ state: "available" })).toEqual({ state: "unavailable" });
    expect(m.parseTaskPreview({ outcome: "created", reviewHash: "h", audienceUserIds: ["a"], roleReaderIds: [1, "b"] })).toEqual({ outcome: "created", reviewHash: "h", audienceUserIds: ["a"], roleReaderIds: ["b"] });
  });
}
