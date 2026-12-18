// Connect 2.0 T052 on mobile: the shared external channel cases.
import { describe, expect, it } from "vitest";
import { registerExternalChannelCases } from "../../shared/communication/externalChannels.cases";

describe("shared external channel cases (mobile)", () => registerExternalChannelCases(it, expect));
