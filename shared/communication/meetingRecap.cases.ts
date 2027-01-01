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
  limits: { segments: 200, characters: 19000, bytes: 60000 },
  transcripts: [{ id: "cap_1", startedAt: "2026-12-17T09:00:00Z", complete: true }],
  transcriptId: "cap_1",
  complete: true,
  segments: [segment("s1", 65000, { selectable: true }), segment("s2", 70000, { selectable: true }), { segmentId: "s3", startMs: 80000, endMs: 81000, selectable: false, text: "withheld words" }],
  ...extra,
});

export const recapExistingTaskAnswer = {
  outcome: "existing",
  reviewHash: "task-hash",
  audienceUserIds: ["me"],
  roleReaderIds: [],
  existingTask: { id: "t", title: "Send the plan", status: "todo", ownerId: "me", dueDate: "" },
  differences: [{ field: "ownerId", approved: "asha", existing: "me" }, { field: "dueDate", approved: "2026-12-24", existing: "" }, { field: "description" }],
};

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
    const many = m.startReview(m.parseRecap(recapDraftAnswer({ draft: { ...recapDraftAnswer().recap.draft, actionItems: [] } }))!);
    many.recipientIds = Array.from({ length: 501 }, (_, i) => "p" + i);
    expect(m.reviewProblems(many)).toEqual(["Share with at most 500 people."]);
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
    expect(m.parseRecap(recapDraftAnswer())!.origin).toBe("person");
    expect(m.parseRecap({ recap: { ...recapDraftAnswer().recap, origin: "auto" } })!.origin).toBe("auto");
    expect(m.parseRecapList({ recaps: [null, { id: "a", state: "draft" }] }).map((r: any) => r.id)).toEqual(["a"]);
  });

  it("shows the exact text behind each entry", () => {
    const recap = m.parseRecap(recapDraftAnswer())!;
    expect(m.citedSegments(["s2", "gone"], recap.sources).map(m.segmentLine)).toEqual(["1:02:05 Asha: Text s2"]);
    expect(m.citedSegments([], recap.sources)).toEqual([]);
  });

  it("counts a selection as the server does, in any script, and stops at the budget", () => {
    const limits = { segments: 3, characters: 12, bytes: 30 };
    const of = (...texts: string[]) => m.parseRecapSources(recapSourcesAnswer({ limits, segments: texts.map((t, i) => segment("s" + i, i * 1000, { selectable: true, text: t })) }));
    const hindi = of("काम", "😀a");
    expect(hindi.limits).toEqual(limits);
    expect(m.selectionSize(hindi.segments)).toEqual({ segments: 2, characters: 3 + 1 + 2 + 1, bytes: 9 + 1 + 5 + 1 });
    expect(m.selectionFits(m.selectionSize(hindi.segments), limits)).toBe(true);
    const long = of("abcde", "abcde", "x");
    expect(m.selectionFits(m.selectionSize(long.segments), limits)).toBe(false);
    expect(m.chooseThatFit(long.segments, limits).map((s: any) => s.segmentId)).toEqual(["s0", "s1"]);
    expect(m.selectionLabel(m.selectionSize([]), limits)).toBe("0 of 3 segments and 0 of 12 characters chosen.");
    expect(m.selectionLabel(m.selectionSize(long.segments), limits)).toContain("choose fewer segments");
    expect(m.selectionFits(m.selectionSize([]), limits)).toBe(false);
    expect(m.parseRecapSources({}).limits).toEqual({ segments: 200, characters: 19000, bytes: 60000 });
    const [withheld, tooLong] = m.parseRecapSources(recapSourcesAnswer({ segments: [segment("a", 0, { reason: "withheld", text: "secret" }), segment("b", 0, { reason: "too_long", text: "long" })] })).segments;
    expect(m.unselectableLabel(withheld)).toContain("withdrew their consent");
    expect(m.unselectableLabel(withheld)).not.toContain("secret");
    expect(m.unselectableLabel(tooLong)).toContain("long (too long");
  });

  it("says how an existing task differs from what was approved", () => {
    const preview = m.parseTaskPreview(recapExistingTaskAnswer);
    expect(preview.existingTask).toEqual({ id: "t", title: "Send the plan", status: "todo", ownerId: "me", dueDate: "" });
    const name = (id: string) => ({ me: "Founder", asha: "Asha" })[id] ?? "Company member";
    expect(preview.differences.map((d: any) => m.differenceLabel(d, name))).toEqual([
      "Owner: you approved Asha, the task has Founder.",
      "Due date: you approved 2026-12-24, the task has none.",
      "Description: different.",
    ]);
  });

  it("tells people what to do when the local model cannot be used", () => {
    expect(m.recapReason("provider_unavailable")).toContain("make a new recap");
    expect(m.recapReason("provider_unavailable")).toContain("administrator");
    expect(m.recapReason("provider_unavailable")).not.toContain("not set up");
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
    expect(m.parseTaskPreview({ outcome: "created", reviewHash: "h", audienceUserIds: ["a"], roleReaderIds: [1, "b"] })).toEqual({ outcome: "created", existingTask: undefined, differences: [], reviewHash: "h", audienceUserIds: ["a"], roleReaderIds: ["b"] });
  });
}
