import { expect, it } from "vitest";
import * as implementation from "../../shared/communication/callLifecycle";
import { registerCallLifecycleCases } from "../../shared/communication/callLifecycle.cases";
// The web client registers the same cases (T028 parity).
registerCallLifecycleCases(it, expect, implementation);
