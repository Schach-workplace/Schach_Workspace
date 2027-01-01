// The note "this person was asked": it must not outlive the app, and the phone always has the last word.
import { beforeEach, expect, it, vi } from "vitest";
import { rememberAsked, shouldAskForAlerts } from "./allowAlerts";

const phone = vi.hoisted(() => ({
  os: "ios",
  safe: new Map<string, string>(), // Keychain or Keystore
  settings: new Map<string, unknown>(), // NSUserDefaults of an iPhone
  permission: { granted: false, canAskAgain: true, status: "undetermined" },
}));
vi.mock("expo", () => ({ isRunningInExpoGo: () => false }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => phone.safe.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void phone.safe.set(key, value),
}));
vi.mock("expo-notifications", () => ({ getPermissionsAsync: async () => phone.permission }));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
  Settings: {
    get: (key: string) => phone.settings.get(key) ?? null,
    set: (values: Record<string, unknown>) => Object.entries(values).forEach(([key, value]) => phone.settings.set(key, value)),
  },
}));

const undecided = { granted: false, canAskAgain: true, status: "undetermined" };
const allowed = { granted: true, canAskAgain: true, status: "granted" };
const refused = { granted: false, canAskAgain: false, status: "denied" };
/** The phone forgets its answer and the files of the app. Only an iPhone keeps the Keychain. */
function installAgain() {
  phone.settings.clear();
  if (phone.os === "android") phone.safe.clear();
  phone.permission = undecided;
}

beforeEach(() => {
  phone.safe.clear();
  phone.settings.clear();
  phone.permission = undecided;
});

it.each(["ios", "android"])("asks once on %s, and again after the app was deleted and installed", async (os) => {
  phone.os = os;
  for (const note of ["later", "asked"] as const) {
    expect(await shouldAskForAlerts("asha")).toBe(true);
    await rememberAsked("asha", note);
    if (note === "asked") phone.permission = refused;
    expect(await shouldAskForAlerts("asha")).toBe(false);
    expect(await shouldAskForAlerts("ravi")).toBe(note === "later");
    installAgain();
  }
  expect(await shouldAskForAlerts("asha")).toBe(true);
});

it("asks again after a reinstall when the alerts were on before", async () => {
  phone.os = "ios";
  phone.safe.set("schach.push.asha", "1"); // the wish stays in the Keychain
  await rememberAsked("asha", "asked");
  phone.permission = allowed;
  expect(await shouldAskForAlerts("asha")).toBe(false);
  installAgain();
  expect(await shouldAskForAlerts("asha")).toBe(true);
});

it("asks on a new iPhone that took the notes from a backup, but respects Not now", async () => {
  phone.os = "ios";
  await rememberAsked("asha", "asked");
  await rememberAsked("ravi", "later");
  phone.permission = undecided; // a new phone never asked
  expect(await shouldAskForAlerts("asha")).toBe(true);
  expect(await shouldAskForAlerts("ravi")).toBe(false);
});

it("keeps the answers from older versions on Android", async () => {
  phone.os = "android";
  phone.safe.set("schach.push.asked.asha", "1");
  expect(await shouldAskForAlerts("asha")).toBe(false);
});
