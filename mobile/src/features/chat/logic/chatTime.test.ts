import { expect, it } from "vitest";
import { clockWords, dayWords, lastSeenWords, listTimeWords } from "./chatTime";

// Written without a zone: the time of the computer that runs the test
const now = new Date("2026-12-24T18:00:00");

it.each([
  ["2026-12-24T00:05:00", "12:05 am"],
  ["2026-12-24T12:10:00", "12:10 pm"],
  ["2026-12-24T16:02:00", "4:02 pm"],
  ["nothing", ""],
])("says the time of %s", (at, words) => expect(clockWords(at)).toBe(words));

it.each([
  ["2026-12-24T01:00:00", "Today"],
  ["2026-12-23T23:59:00", "Yesterday"],
  ["2026-12-21T09:00:00", "Monday, 21 December"],
  ["2025-12-21T09:00:00", "Sunday, 21 December 2025"],
])("says the day of %s", (at, words) => expect(dayWords(at, now)).toBe(words));

it.each([
  ["2026-12-24T12:26:00", "12:26 pm"],
  ["2026-12-23T23:59:00", "Yesterday"],
  ["2026-12-21T09:00:00", "Mon 21 Dec"],
  ["2025-12-21T09:00:00", "Sun 21 Dec 2025"],
  ["nothing", ""],
  [undefined, ""],
])("says the time in the list of chats: %s", (at, words) => expect(listTimeWords(at, now)).toBe(words));

it.each([
  ["2026-12-24T16:02:00", "Last seen today at 4:02 pm"],
  ["2026-12-23T16:02:00", "Last seen yesterday at 4:02 pm"],
  ["2026-12-21T16:02:00", "Last seen 21 Dec at 4:02 pm"],
  ["2025-12-21T16:02:00", "Last seen 21 Dec 2025 at 4:02 pm"],
  [undefined, "Offline"],
])("says when a person was there: %s", (at, words) => expect(lastSeenWords(at, now)).toBe(words));
