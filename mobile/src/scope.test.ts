import { it, expect, vi } from "vitest";

const stores = vi.hoisted(() => ({ socket: false, capture: false, saved: false }));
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
// The store itself has its own tests (savedData.test.ts).
vi.mock("./features/shell/savedData", () => ({
  savedData: {
    reset: async () => {
      stores.saved = false;
    },
  },
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));

import * as implementation from "./scope";
import { appBadge, applyAppBadge, shownAppBadge } from "./appBadge";
import { keptForms } from "./features/shell/keepForm";
import { openedRecently } from "./features/search/openedRecently";
import { iosCallKitSnapshot, setIosCallKitMode, setIosCallKitRinging } from "./callsNative/iosCallKitState";

appBadge.set = async () => {};
import * as drafts from "../../shared/communication/drafts";
import * as attempts from "../../shared/business/attempts";
import * as exportKeys from "../../shared/communication/exportSelection";
import * as spaces from "../../shared/communication/spaces";
import * as search from "../../shared/communication/search";
import { registerScopeResetCases } from "../../shared/communication/scopeReset.cases";

registerScopeResetCases(it, expect, implementation, { drafts, attempts, exports: exportKeys, spaces, search }, [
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
  // M2-T05: the last company data on this phone.
  {
    name: "saved_data",
    seed: () => {
      stores.saved = true;
    },
    present: () => stores.saved,
  },
  // M2-T06: what was typed in a form that was not sent.
  {
    name: "kept_forms",
    seed: () => keptForms.keep("task/new", { title: "Zirconledger review" }),
    present: () => keptForms.unsaved,
  },
  // M3-T04: what the person opened last.
  {
    name: "opened_recently",
    seed: () => void openedRecently.remember("company-a", { kind: "meeting", id: "meeting-a" }),
    present: () => openedRecently.read().records.length > 0,
  },
  {
    name: "app_badge",
    seed: () => applyAppBadge(4),
    present: () => shownAppBadge() !== 0,
  },
  // T031: CallKit presentation and ringing invitations end on sign-out only.
  {
    name: "ios_callkit",
    keepOn: ["company_switch", "denied"],
    seed: () => {
      setIosCallKitMode(true);
      setIosCallKitRinging(1);
    },
    present: () => iosCallKitSnapshot().mode || iosCallKitSnapshot().ringing > 0,
  },
]);
