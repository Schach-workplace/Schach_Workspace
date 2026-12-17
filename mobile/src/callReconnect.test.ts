import { expect, it } from "vitest";
import * as implementation from "../../shared/communication/callReconnect";
import { registerCallReconnectCases } from "../../shared/communication/callReconnect.cases";

registerCallReconnectCases(it, expect, implementation);
