// Connect 2.0 T042 on mobile: the shared breakout cases.
import { describe, expect, it } from "vitest";
import { registerBreakoutCases } from "../../shared/communication/breakouts.cases";

describe("shared breakout cases (mobile)", () => registerBreakoutCases(it, expect));
