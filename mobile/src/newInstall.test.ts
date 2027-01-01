// The app was deleted and installed again on an iPhone: the Keychain is still there, the folder of the app is not.
import { beforeEach, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({
  os: "ios",
  keychain: new Map<string, string>(),
  files: new Set<string>(),
  broken: false,
}));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
}));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: async (key: string) => phone.keychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void phone.keychain.set(key, value),
  deleteItemAsync: async (key: string) => void phone.keychain.delete(key),
}));
vi.mock("expo-file-system", () => {
  class Entry {
    constructor(_root: string, readonly name: string) {}
    get exists() {
      if (phone.broken) throw Error("no folder");
      return phone.files.has(this.name);
    }
    create() {
      phone.files.add(this.name);
    }
  }
  return { Paths: { document: "documents" }, File: Entry, Directory: Entry };
});

const SERVER = "https://workspace.example.in";
const fetched = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, status: 200, json: async () => ({}) }));
/** A new process of the app: nothing is in the memory. */
async function start() {
  vi.resetModules();
  const [{ NativeClient }, { readLook }, scope] = await Promise.all([
    import("./client"),
    import("./features/look/companyLook"),
    import("../../shared/communication/scopeStores"),
  ]);
  const cleared = vi.fn();
  scope.registerScopeReset("test", cleared);
  const client = new NativeClient();
  const look = readLook(); // the opening asks at the same time
  await client.restore();
  return { client, look: await look, cleared };
}
function signedIn() {
  phone.keychain.set("schach.session", "token-of-before");
  phone.keychain.set("schach.endpoint", SERVER);
  phone.keychain.set("schach.look", "karotrip");
}

beforeEach(() => {
  phone.os = "ios";
  phone.keychain.clear();
  phone.files.clear();
  phone.broken = false;
  fetched.mockClear();
  vi.stubGlobal("fetch", fetched);
  vi.stubGlobal("__DEV__", false);
});

it("asks for the sign-in after the app was deleted and installed, and shows no company", async () => {
  signedIn();
  const { client, look, cleared } = await start();
  expect(client.token).toBe("");
  expect(phone.keychain.has("schach.session")).toBe(false);
  expect(look).toBeNull();
  expect(cleared).toHaveBeenCalledWith("logout");
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(fetched.mock.calls[0]).toMatchObject([
    SERVER + "/api/auth/logout", { headers: { Authorization: "Bearer token-of-before" } },
  ]);
});

it("keeps the next sign-in, in the same start and in every later one", async () => {
  signedIn();
  const { client } = await start();
  signedIn();
  await client.restore();
  expect(client.token).toBe("token-of-before");
  const later = await start();
  expect(later.client.token).toBe("token-of-before");
  expect(later.look).toBe("karotrip");
  expect(later.cleared).not.toHaveBeenCalled();
});

it.each(["connect-offline", "workplace-saved-data"])("signs nobody out with an update (%s)", async (folder) => {
  signedIn();
  phone.files.add(folder);
  expect((await start()).client.token).toBe("token-of-before");
  phone.files.delete(folder); // for example after a switch of the company
  expect((await start()).client.token).toBe("token-of-before");
});

it("signs nobody out when the folder cannot be read", async () => {
  signedIn();
  phone.broken = true;
  expect((await start()).client.token).toBe("token-of-before");
});

it("waits long enough for the server on a slow phone", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    signedIn();
    fetched.mockImplementationOnce(() => new Promise(() => {}));
    await start();
    const { signal } = fetched.mock.calls[0]![1]!;
    vi.advanceTimersByTime(50_000);
    expect(signal!.aborted).toBe(false);
    vi.advanceTimersByTime(20_000);
    expect(signal!.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it("also works without internet", async () => {
  signedIn();
  fetched.mockRejectedValueOnce(new Error("offline"));
  expect((await start()).client.token).toBe("");
});

it("changes nothing on Android", async () => {
  phone.os = "android";
  signedIn();
  expect((await start()).client.token).toBe("token-of-before");
  expect(phone.files.size).toBe(0);
});
