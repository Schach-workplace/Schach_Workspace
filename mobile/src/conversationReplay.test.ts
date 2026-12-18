import { it, expect } from "vitest";
import * as history from "./conversationSync";
import * as drafts from "./conversationDrafts";
import { registerReplayCases } from "../../shared/communication/replay.cases";
registerReplayCases(it, expect, { history, drafts });
