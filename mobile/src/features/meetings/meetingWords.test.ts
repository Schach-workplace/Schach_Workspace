import { expect, it } from "vitest";
import { MEETING_REMINDER_CHOICES } from "../../../../shared/communication/meetings";
import { answerChoices, answerWords, meetingRefusalWords, reminderWords, repeatWords } from "./meetingWords";

it("uses the words of the design for answers and reminders", () => {
  expect(answerWords.needs_action).toBe("No answer yet");
  expect(answerChoices.map(({ label }) => label)).toEqual(["Yes", "Maybe", "No"]);
  expect(MEETING_REMINDER_CHOICES.map(reminderWords)).toEqual([
    "No reminder",
    "When it starts",
    "5 minutes before",
    "10 minutes before",
    "15 minutes before",
    "30 minutes before",
    "1 hour before",
    "1 day before",
  ]);
});

it("says a repeat rule in one sentence", () => {
  expect(repeatWords(null)).toBe("Does not repeat");
  expect(repeatWords({ frequency: "weekly", interval: 1, byDay: ["MO", "TH"], count: 12 })).toBe(
    "Every week on Mon and Thu, 12 times",
  );
  expect(repeatWords({ frequency: "weekly", interval: 2, byDay: ["MO", "WE", "FR"], count: 1 })).toBe(
    "Every 2 weeks on Mon, Wed and Fri, 1 time",
  );
  expect(repeatWords({ frequency: "monthly", interval: 3 })).toBe("Every 3 months");
  expect(repeatWords({ frequency: "daily", interval: 1, until: "2027-03-31" })).toMatch(/^Every day, until 31.Mar.2027$/);
});

it("has a sentence for a known refusal and keeps the sentence of the server for the rest", () => {
  expect(meetingRefusalWords("host_present", "x")).toBe("The host is still here. Ask the host to make you host.");
  expect(meetingRefusalWords("something_new", "The server said this.")).toBe("The server said this.");
  expect(meetingRefusalWords(undefined, "The server said this.")).toBe("The server said this.");
});
