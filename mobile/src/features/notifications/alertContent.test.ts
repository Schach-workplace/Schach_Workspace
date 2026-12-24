// U-NOTIF-16: the text and the buttons of an alert, with and without details.
import { expect, it } from "vitest";
import { ALERT_ACTIONS, type AlertPreview } from "../../../../shared/communication/notifications";
import { alertContent, startsText } from "./alertContent";

const NOW = Date.parse("2027-01-04T10:00:00Z");
const preview = (more: Partial<AlertPreview>): AlertPreview => ({
  companyId: "c", eventId: "e", type: "message", kind: "message", general: "New message", title: "Person One", count: 1,
  showDetails: true, actions: [...ALERT_ACTIONS], group: false, automated: false, waitingGuest: false, ...more,
});
const said = (more: Partial<AlertPreview>) => {
  const { title, text, buttons } = alertContent(preview(more), NOW);
  return { title, text, buttons: buttons.map(({ label }) => label) };
};

it("says the words of a person, plain and with Reply", () => {
  expect(said({ text: "Can you check **this**?", format: "md1", conversationId: "room" })).toEqual({
    title: "Person One", text: expect.stringContaining("Can you check") as string, buttons: ["Reply", "Mark read"],
  });
});

it("counts the new messages of a group and names who wrote", () => {
  expect(said({ title: "Group One", group: true, count: 3, personName: "Neha Kulkarni", text: "The pour moves." })).toEqual({
    title: "Group One, 3 new", text: "Neha: The pour moves.", buttons: ["Open", "Mark read"],
  });
});

it("marks an automated message and shows no picture of a person", () => {
  const p = preview({ group: true, automated: true, personName: "Neha Kulkarni", text: "Report is ready" });
  expect(alertContent(p, NOW)).toMatchObject({ text: "Automated message: Report is ready", person: "" });
});

it("says what is missing in general words", () => {
  expect(said({}).text).toBe("New message");
  expect(said({ type: "meeting_lobby", general: "Someone wants to join", title: "Review" }).title).toBe("Someone wants to join");
  expect(said({ type: "meeting_reminder", title: "Review" }).text).toBe("");
});

it.each([
  ["2027-01-04T10:10:00Z", "Starts in 10 minutes."],
  ["2027-01-04T10:00:30Z", "Starts in 1 minute."],
  ["2027-01-04T12:00:00Z", "Starts in 2 hours."],
  ["2027-01-04T09:59:00Z", "Started already."],
  ["", ""],
])("counts the minutes from the moment the alert shows (%s)", (start, text) => {
  expect(startsText(start, NOW)).toBe(text);
});

it("gives a meeting Join and Details, until it ends", () => {
  const p = preview({ type: "meeting_reminder", title: "Review", meetingId: "m", occurrenceId: "o", startAt: "2027-01-04T10:10:00Z", endAt: "2027-01-04T11:00:00Z" });
  expect(alertContent(p, NOW)).toMatchObject({ title: "Review", text: "Starts in 10 minutes.", until: Date.parse("2027-01-04T11:00:00Z") });
  expect(said(p).buttons).toEqual(["Join", "Details"]);
});

it("calls only a guest a guest", () => {
  const lobby = { type: "meeting_lobby", title: "Review", waitingName: "Kiran Shetty" } as const;
  expect(said({ ...lobby, waitingGuest: true })).toEqual({ title: "Kiran Shetty wants to join", text: "Guest. Review", buttons: ["Reject", "Approve"] });
  expect(said(lobby).text).toBe("Review");
});

it("says a missed call of a person and of a group", () => {
  expect(said({ type: "missed_call", personName: "Person One", callKind: "audio" })).toEqual({
    title: "Missed voice call", text: "Person One", buttons: ["Call back", "Message"],
  });
  expect(said({ type: "missed_call", group: true, conversationName: "Group One", callKind: "video" })).toEqual({
    title: "Missed group video call", text: "Group One", buttons: ["Open chat", "Clear"],
  });
});

it("shows only buttons that the server allows, and opens in any case", () => {
  expect(said({ actions: ["mark_read"] }).buttons).toEqual(["Mark read"]);
  expect(said({ type: "meeting_lobby", actions: [] }).buttons).toEqual([]);
  expect(said({ type: "work", actions: [] }).buttons).toEqual(["Open"]);
});

it("keeps names out of the general text, which is all that a locked phone shows with details off", () => {
  const content = alertContent(preview({ showDetails: false, personName: "Person One", text: "Secret" }), NOW);
  expect(content).toMatchObject({ showDetails: false, general: "New message" });
  expect(content.general).not.toMatch(/Person|Secret/);
});
