// Connect 2.0 T036 on mobile: the shared meeting time, form and parsing cases.
import { describe, expect, it } from "vitest";
import { registerMeetingCases } from "../../shared/communication/meetings.cases";

describe("shared meeting cases (mobile)", () => registerMeetingCases(it, expect));
