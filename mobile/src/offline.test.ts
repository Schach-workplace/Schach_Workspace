import { it, expect } from "vitest";
import { registerOfflineCases } from "../../shared/communication/offline.cases";

// T024: durable drafts and the offline queue (shared with web).
registerOfflineCases(it, expect);
