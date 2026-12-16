import { describe, expect, it, vi } from "vitest";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// The real AES calls are native; this suite injects node:crypto instead.
vi.mock("expo-crypto", () => ({}));
vi.mock("expo-secure-store", () => ({ WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6 }));
// An in-memory document directory for expo-file-system's File and Directory.
const fs = vi.hoisted(() => ({ files: new Map<string, string>(), dirs: new Set<string>() }));
vi.mock("expo-file-system", () => {
  const path = (parent: unknown, name: string) =>
    (typeof parent === "string" ? parent : (parent as { uri: string }).uri) + "/" + name;
  class Directory {
    uri: string;
    constructor(parent: unknown, name: string) {
      this.uri = path(parent, name);
    }
    get exists() {
      return fs.dirs.has(this.uri);
    }
    create() {
      fs.dirs.add(this.uri);
    }
    delete() {
      fs.dirs.delete(this.uri);
      for (const k of [...fs.files.keys()]) if (k.startsWith(this.uri + "/")) fs.files.delete(k);
    }
  }
  class File {
    uri: string;
    constructor(parent: unknown, name: string) {
      this.uri = path(parent, name);
    }
    get exists() {
      return fs.files.has(this.uri);
    }
    create() {
      fs.files.set(this.uri, "");
    }
    async text() {
      return fs.files.get(this.uri)!;
    }
    async write(value: string) {
      fs.files.set(this.uri, value);
    }
    delete() {
      fs.files.delete(this.uri);
    }
  }
  return { Directory, File, Paths: { document: "file:///documents" } };
});

import { documentFileStore, nativeCipher, OFFLINE_KEY_NAME, utf8Bytes, utf8Text } from "./offlineVault";
import { sealedVault } from "../../shared/communication/offlineVault";

/** AES-256-GCM with node:crypto, shaped like the expo-crypto calls we make. */
function nodeAes() {
  type Key = { raw: Buffer; encoded(e: "hex"): Promise<string> };
  const keyOf = (raw: Buffer): Key => ({ raw, encoded: async () => raw.toString("hex") });
  return {
    generated: 0,
    async generate() {
      this.generated++;
      return keyOf(randomBytes(32)) as never;
    },
    async importHex(hex: string) {
      return keyOf(Buffer.from(hex, "hex")) as never;
    },
    async encrypt(plain: Uint8Array, key: Key) {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", key.raw, iv);
      const body = Buffer.concat([c.update(plain), c.final()]);
      return Buffer.concat([iv, body, c.getAuthTag()]).toString("base64");
    },
    async decrypt(combined: string, key: Key) {
      const all = Buffer.from(combined, "base64");
      const d = createDecipheriv("aes-256-gcm", key.raw, all.subarray(0, 12));
      d.setAuthTag(all.subarray(all.length - 16));
      return new Uint8Array(Buffer.concat([d.update(all.subarray(12, all.length - 16)), d.final()]));
    },
  };
}

function fakeSecureStore() {
  const items = new Map<string, string>();
  const options: unknown[] = [];
  return {
    items,
    options,
    async getItemAsync(k: string, o?: unknown) {
      options.push(o);
      return items.get(k) ?? null;
    },
    async setItemAsync(k: string, v: string, o?: unknown) {
      options.push(o);
      items.set(k, v);
    },
    async deleteItemAsync(k: string) {
      items.delete(k);
    },
  };
}

describe("native offline vault (T024.02)", () => {
  it("round-trips any Unicode text through UTF-8", () => {
    const text = "Plan ✓ — naïve 漢字 🚀 \u0000 end";
    expect(utf8Text(utf8Bytes(text))).toBe(text);
    expect([...utf8Bytes("é")]).toEqual([0xc3, 0xa9]);
  });

  it("keeps only AES-GCM ciphertext in files and the key only in SecureStore, this device only", async () => {
    fs.files.clear();
    fs.dirs.clear();
    const secure = fakeSecureStore();
    const aes = nodeAes();
    const keyOptions = { keychainAccessible: "this-device-only" as never };
    const vault = sealedVault(documentFileStore(), nativeCipher(secure, aes as never, keyOptions));
    await vault.write("scope-1", "Quarterly zirconledger");
    await vault.write("scope-1", "Quarterly zirconledger, edited");
    expect(await vault.read("scope-1")).toBe("Quarterly zirconledger, edited");
    expect([...fs.files.keys()].sort()).toEqual([
      "file:///documents/connect-offline/scope-1.a",
      "file:///documents/connect-offline/scope-1.b",
    ]);
    expect([...fs.files.values()].join("")).not.toContain("zirconledger");
    expect(secure.items.get(OFFLINE_KEY_NAME)).toMatch(/^[0-9a-f]{64}$/);
    expect(aes.generated).toBe(1);
    expect(secure.options.every((o) => o === keyOptions)).toBe(true);
    // A copied file (a backup) cannot be opened once the key is gone.
    const copy = new Map(fs.files);
    await vault.wipe();
    expect(fs.files.size).toBe(0);
    expect(secure.items.has(OFFLINE_KEY_NAME)).toBe(false);
    fs.dirs.add("file:///documents/connect-offline");
    for (const [k, v] of copy) fs.files.set(k, v);
    expect(await sealedVault(documentFileStore(), nativeCipher(secure, aes as never, keyOptions)).read("scope-1")).toBe(null);
  });
});
