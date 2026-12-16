import { expect, it } from "vitest";
import * as implementation from "../../shared/communication/callMedia";
import * as session from "../../shared/communication/callMediaSession";
import * as lifecycle from "../../shared/communication/callLifecycle";
import { registerCallMediaCases } from "../../shared/communication/callMedia.cases";
import { registerCallMediaSessionCases } from "../../shared/communication/callMediaSession.cases";
// The web client registers the same cases (T029 parity).
registerCallMediaCases(it, expect, implementation, lifecycle);
registerCallMediaSessionCases(it, expect, session, implementation, lifecycle);
