import { describe, expect, it } from "vitest";
import { formatWorkDate } from "../../workDates";
import { activityWords } from "./activityWords";

describe("the words of an activity", () => {
  it("puts the person before what they did", () => {
    expect(activityWords("comment_added", "The bank asks for a copy", "Dev Kulkarni")).toEqual({
      title: "Dev Kulkarni added a comment",
      detail: "The bank asks for a copy",
    });
    expect(activityWords("review_approve", "Accepted the work.", "Dev Kulkarni").detail).toBeUndefined();
  });

  it("does not make a broken sentence of an action without words of its own", () => {
    expect(activityWords("work_request_created", "Work requested: New colour for the crane model.", "Neha Kapoor")).toEqual({
      title: "Work request created",
      person: "Neha Kapoor",
      detail: "New colour for the crane model.",
    });
    expect(activityWords("work_request_declined", "Work request declined: Drawing.", "Arjun Shah").detail).toBe("Drawing.");
  });

  it("says a change with words of people, and nothing twice", () => {
    const { detail } = activityWords("task_updated", "Changed ownerId, status. Status: todo → in_review.", "Una");
    expect(detail).toContain("Status changed from To do to In review.");
    expect(detail).not.toContain("ownerId");
    expect(activityWords("comment_added", "Added a comment.", "Una").detail).toBeUndefined();
  });

  it("shows no date of the server and no code before a name", () => {
    expect(activityWords("recurrence_created", "Next daily occurrence of SCH-1039; deadline 2026-12-23.", "The app")).toEqual({
      title: "The app created a recurring task",
      detail: `The next daily task of SCH-1039. Deadline: ${formatWorkDate("2026-12-23")}.`,
    });
    const created = activityWords("task_created", "SCH-1055: Order the bolts; original deadline 2026-12-27.", "Arjun Shah");
    expect(created.detail).toMatch(/^Order the bolts\. First deadline: 27 Dec 2026\.$/);
    expect(
      activityWords("work_request_scheduled", "Work request scheduled: Check the offer: Kabir Patel starts 2026-12-25 and delivers by 2026-12-30.", "Arjun Shah").detail,
    ).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});
