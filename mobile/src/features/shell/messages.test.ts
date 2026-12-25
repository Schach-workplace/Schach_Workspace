// U-SHELL-03: old message kinds become new ones.
import { describe, expect, it } from "vitest";
import {
  changeMessageScope,
  fromFeedback,
  hideMessage,
  isAlert,
  messageTime,
  noMessages,
  showMessage,
  splitSentence,
  spokenMessage,
} from "./messages";

const done = { kind: "done", title: "Task created" } as const;

describe("old kinds", () => {
  it("become done, information and failed", () => {
    expect(fromFeedback("Expense approved.", "success")).toEqual({ kind: "done", title: "Expense approved" });
    expect(fromFeedback("Your camera is off", "warning")).toEqual({ kind: "info", title: "Your camera is off" });
    expect(fromFeedback("Message not sent. Check your connection.", "error")).toEqual({
      kind: "failed", title: "Message not sent", detail: "Check your connection.",
    });
    expect(fromFeedback("Saved")?.kind).toBe("done");
    expect(fromFeedback("  ")).toBeNull();
  });

  it("splits only at the end of a sentence", () => {
    expect(splitSentence("Approved by Dr. Rao. Finance can pay it now.")).toEqual({
      title: "Approved by Dr. Rao", detail: "Finance can pay it now.",
    });
    expect(splitSentence("Version 2.5 is saved.")).toEqual({ title: "Version 2.5 is saved" });
    expect(splitSentence("Try again? Yes.")).toEqual({ title: "Try again?", detail: "Yes." });
    expect(splitSentence("Uploading...")).toEqual({ title: "Uploading..." });
  });
});

describe("time on the screen", () => {
  it("is 4 seconds, 7 with an action, and failed stays", () => {
    const action = { label: "Undo", onPress: () => {} };
    expect(messageTime(done)).toBe(4000);
    expect(messageTime({ ...done, action })).toBe(7000);
    expect(messageTime({ kind: "missing", title: "Finish the last check first" })).toBe(4000);
    expect(messageTime({ kind: "failed", title: "Not sent" })).toBeNull();
    expect(messageTime({ kind: "failed", title: "Not sent", action })).toBeNull();
    expect(messageTime({ kind: "working", title: "Uploading" })).toBeNull();
  });

  it("says title and detail to a screen reader", () => {
    expect(spokenMessage({ kind: "failed", title: "Not sent", detail: "Check your connection." }))
      .toBe("Not sent. Check your connection.");
    expect(isAlert({ kind: "failed", title: "Not sent" })).toBe(true);
    expect(isAlert(done)).toBe(false);
  });
});

describe("company", () => {
  it("does not show the late message of the old company", () => {
    const inA = showMessage(noMessages("A"), "A", done);
    expect(inA.now).toMatchObject(done);
    const inB = changeMessageScope(inA, "B");
    expect(inB.now).toBeNull();
    expect(showMessage(inB, "A", done)).toBe(inB);
    expect(showMessage(inB, "B", { kind: "done", title: "Company switched" }).now?.title).toBe("Company switched");
  });

  it("keeps what is said during the check of the access, for the same scope only", () => {
    const missing = { kind: "missing", title: "Choose a file up to 25 MB" } as const;
    const checking = showMessage(changeMessageScope(noMessages("A"), null), "A", missing, 1000);
    expect(checking.now).toBeNull();
    const back = changeMessageScope(checking, "A", 3000);
    expect(back.now).toMatchObject(missing);
    // Once: it does not come back after the next check
    expect(changeMessageScope(changeMessageScope(back, null), "A").now).toBeNull();
    // Another person, company or access never sees it, not even later
    const other = changeMessageScope(checking, "B", 3000);
    expect(other.now).toBeNull();
    expect(changeMessageScope(changeMessageScope(other, null), "A", 4000).now).toBeNull();
  });

  it("drops old news after a long time away, but not a failure", () => {
    const away = changeMessageScope(noMessages("A"), null);
    expect(changeMessageScope(showMessage(away, "A", done, 1000), "A", 60_000).now).toBeNull();
    const failed = { kind: "failed", title: "Not saved" } as const;
    expect(changeMessageScope(showMessage(away, "A", failed, 1000), "A", 60_000).now).toMatchObject(failed);
  });

  it("shows nothing when nobody is signed in", () => {
    expect(showMessage(noMessages(), null, done).now).toBeNull();
  });

  it("closes only the message that was meant", () => {
    const one = showMessage(noMessages("A"), "A", done);
    const two = showMessage(one, "A", { kind: "failed", title: "Not saved" });
    expect(two.now?.id).not.toBe(one.now?.id);
    expect(hideMessage(two, one.now!.id)).toBe(two);
    expect(hideMessage(two, two.now!.id).now).toBeNull();
    expect(changeMessageScope(two, "A")).toBe(two);
  });
});
