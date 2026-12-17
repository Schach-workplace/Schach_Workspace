// Connect 2.0 T040 on mobile: the shared meeting chat, hand, reaction and poll cases.
import { describe, expect, it } from "vitest";
import { registerMeetingLiveCases } from "../../shared/communication/meetingLive.cases";

describe("shared meeting live cases (mobile)", () => registerMeetingLiveCases(it, expect));
