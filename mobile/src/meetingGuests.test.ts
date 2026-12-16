// Connect 2.0 T037 on mobile: the shared meeting guest cases.
import { describe, expect, it } from "vitest";
import { registerMeetingGuestCases } from "../../shared/communication/meetingGuests.cases";

describe("shared meeting guest cases (mobile)", () => registerMeetingGuestCases(it, expect));
