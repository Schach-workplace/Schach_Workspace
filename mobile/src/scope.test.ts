import { it, expect, vi } from "vitest";

const stores = vi.hoisted(() => ({ socket: false, capture: false }));
vi.mock("./realtime", () => ({
  resetRealtime: () => {
    stores.socket = false;
  },
}));
vi.mock("./capture", () => ({
  clearCaptures: () => {
    stores.capture = false;
  },
}));

import * as implementation from "./scope";
import * as drafts from "../../shared/communication/drafts";
import * as attempts from "../../shared/business/attempts";
import * as exportKeys from "../../shared/communication/exportSelection";
import * as spaces from "../../shared/communication/spaces";
import { registerScopeResetCases } from "../../shared/communication/scopeReset.cases";

registerScopeResetCases(it, expect, implementation, { drafts, attempts, exports: exportKeys, spaces }, [
  {
    name: "realtime",
    keepOn: ["denied"],
    seed: () => {
      stores.socket = true;
    },
    present: () => stores.socket,
  },
  {
    name: "captures",
    seed: () => {
      stores.capture = true;
    },
    present: () => stores.capture,
  },
]);
