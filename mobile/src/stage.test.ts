import { expect, it } from "vitest";
import * as implementation from "../../shared/communication/stage";
import { registerStageCases } from "../../shared/communication/stage.cases";
// The web client registers the same cases (T043 parity).
registerStageCases(it, expect, implementation);
