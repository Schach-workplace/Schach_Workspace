import { it, expect } from "vitest";
import * as implementation from "../../shared/communication/history";
import { registerHistoryCases } from "../../shared/communication/history.cases";
registerHistoryCases(it, expect, implementation);
