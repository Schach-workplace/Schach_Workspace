import { expect, it } from "vitest";
import * as implementation from "../../shared/communication/huddles";
import { registerHuddleCases } from "../../shared/communication/huddles.cases";
// The web client registers the same cases (T034 parity).
registerHuddleCases(it, expect, implementation);
