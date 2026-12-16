// Connect 2.0 T024.02: the native device vault for drafts and queued sends.
//
// Records are files in the app's private document directory
// (connect-offline/), each sealed with AES-256-GCM (expo-crypto, a fresh
// nonce per record). The key is generated on the device and kept only in
// SecureStore (iOS Keychain / Android Keystore-backed storage) with
// WHEN_UNLOCKED_THIS_DEVICE_ONLY, so it is never in a backup or on another
// device: a backed-up or copied file cannot be opened. A scope reset deletes
// the key first, then the files.
import * as SecureStore from "expo-secure-store";
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import {
  sealedVault,
  type OfflineCipher,
  type OfflineVault,
  type RawOfflineStore,
} from "../../shared/communication/offlineVault";

export const OFFLINE_KEY_NAME = "schach.connect.offline.key";
export const OFFLINE_DIRECTORY = "connect-offline";

/** UTF-8 through percent-encoding (no TextDecoder dependency on Hermes). */
export function utf8Bytes(text: string): Uint8Array {
  const encoded = encodeURIComponent(text);
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i++) {
    if (encoded[i] === "%") {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(encoded.charCodeAt(i));
  }
  return Uint8Array.from(bytes);
}
export function utf8Text(bytes: Uint8Array): string {
  let encoded = "";
  for (const b of bytes) encoded += "%" + b.toString(16).padStart(2, "0");
  return decodeURIComponent(encoded);
}

interface SecureKeyStore {
  getItemAsync(key: string, options?: SecureStore.SecureStoreOptions): Promise<string | null>;
  setItemAsync(key: string, value: string, options?: SecureStore.SecureStoreOptions): Promise<void>;
  deleteItemAsync(key: string, options?: SecureStore.SecureStoreOptions): Promise<void>;
}
interface Aes {
  generate(): Promise<AESEncryptionKey>;
  importHex(hex: string): Promise<AESEncryptionKey>;
  encrypt(plain: Uint8Array, key: AESEncryptionKey): Promise<string>;
  decrypt(combined: string, key: AESEncryptionKey): Promise<Uint8Array>;
}

const expoAes: Aes = {
  generate: () => AESEncryptionKey.generate(),
  importHex: (hex) => AESEncryptionKey.import(hex, "hex"),
  async encrypt(plain, key) {
    return (await aesEncryptAsync(plain, key)).combined("base64");
  },
  decrypt: (combined, key) => aesDecryptAsync(AESSealedData.fromCombined(combined), key, { output: "bytes" }),
};

export function nativeCipher(
  secure: SecureKeyStore = SecureStore,
  aes: Aes = expoAes,
  keyOptions: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY },
): OfflineCipher {
  let current: Promise<AESEncryptionKey> | null = null;
  const key = () =>
    (current ??= secure.getItemAsync(OFFLINE_KEY_NAME, keyOptions).then(async (hex) => {
      if (hex) return aes.importHex(hex);
      const fresh = await aes.generate();
      await secure.setItemAsync(OFFLINE_KEY_NAME, await fresh.encoded("hex"), keyOptions);
      return fresh;
    })).catch((e) => {
      current = null;
      throw e;
    });
  return {
    async seal(plain) {
      return "n1." + (await aes.encrypt(utf8Bytes(plain), await key()));
    },
    async open(sealed) {
      if (!sealed.startsWith("n1.")) throw new Error("Unknown record.");
      const hex = await secure.getItemAsync(OFFLINE_KEY_NAME, keyOptions);
      if (!hex) throw new Error("No device key.");
      return utf8Text(await aes.decrypt(sealed.slice(3), await aes.importHex(hex)));
    },
    async destroy() {
      current = null;
      await secure.deleteItemAsync(OFFLINE_KEY_NAME, keyOptions);
    },
  };
}

/** Sealed records as files in the app's private document directory. */
export function documentFileStore(root: () => Directory = () => new Directory(Paths.document, OFFLINE_DIRECTORY)): RawOfflineStore {
  return {
    async get(name) {
      const file = new File(root(), name);
      return file.exists ? file.text() : null;
    },
    async set(name, value) {
      const dir = root();
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      const file = new File(dir, name);
      if (!file.exists) file.create();
      await file.write(value);
    },
    async delete(name) {
      const file = new File(root(), name);
      if (file.exists) file.delete();
    },
    async clear() {
      const dir = root();
      if (dir.exists) dir.delete();
    },
  };
}

/** The app's vault, or null if the platform cannot provide one. */
export function nativeOfflineVault(): OfflineVault | null {
  try {
    return sealedVault(documentFileStore(), nativeCipher());
  } catch {
    return null;
  }
}
