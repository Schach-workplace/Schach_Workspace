// Connect 2.0 T024.02: the browser's device vault for drafts and queued sends.
//
// Records live in IndexedDB, sealed with AES-256-GCM under a WebCrypto key
// that is generated non-extractable and kept in the same database (a
// structured-clone CryptoKey: script can use it but never read its bytes).
// This is not a hardware vault: it keeps the text out of plain storage files
// and lets a scope reset crypto-shred everything by deleting the key, but it
// does not protect against script running on this origin or a person with
// the unlocked browser profile. See docs/connect-2.0/evidence/T024_OFFLINE.md.
import {
  sealedVault,
  type OfflineCipher,
  type OfflineVault,
  type RawOfflineStore,
} from '../../../shared/communication/offlineVault';

const DATABASE = 'schach-connect-offline';
const RECORDS = 'records';
const KEYS = 'keys';
const DEVICE_KEY = 'device';

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(RECORDS)) db.createObjectStore(RECORDS);
      if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB is unavailable.'));
    request.onblocked = () => reject(new Error('IndexedDB is blocked by another tab.'));
  });
}

/** Runs one request in its own transaction and waits for the commit. */
function inStore<T>(
  db: Promise<IDBDatabase>,
  store: string,
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return db.then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const tx = d.transaction(store, mode);
        let value: T;
        requestResult(run(tx.objectStore(store))).then((v) => {
          value = v;
        }, reject);
        tx.oncomplete = () => resolve(value);
        tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
      }),
  );
}

export function indexedDbParts(factory: IDBFactory) {
  let db: Promise<IDBDatabase> | null = null;
  const database = () => (db ??= openDatabase(factory));
  const records: RawOfflineStore = {
    async get(name) {
      const v = await inStore<unknown>(database(), RECORDS, 'readonly', (s) => s.get(name));
      return typeof v === 'string' ? v : null;
    },
    async set(name, value) {
      await inStore(database(), RECORDS, 'readwrite', (s) => s.put(value, name));
    },
    async delete(name) {
      await inStore(database(), RECORDS, 'readwrite', (s) => s.delete(name));
    },
    async clear() {
      await inStore(database(), RECORDS, 'readwrite', (s) => s.clear());
    },
  };
  const keys = {
    async load(): Promise<CryptoKey | null> {
      const v = await inStore<unknown>(database(), KEYS, 'readonly', (s) => s.get(DEVICE_KEY));
      return (v as CryptoKey | undefined) ?? null;
    },
    async save(key: CryptoKey) {
      await inStore(database(), KEYS, 'readwrite', (s) => s.put(key, DEVICE_KEY));
    },
    async remove() {
      await inStore(database(), KEYS, 'readwrite', (s) => s.delete(DEVICE_KEY));
    },
  };
  return { records, keys };
}

const toBase64 = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export interface CryptoKeyStore {
  load(): Promise<CryptoKey | null>;
  save(key: CryptoKey): Promise<void>;
  remove(): Promise<void>;
}

/** AES-256-GCM with a fresh 96-bit IV per record and a non-extractable key. */
export function webCryptoCipher(subtle: SubtleCrypto, random: Crypto, keys: CryptoKeyStore): OfflineCipher {
  let current: Promise<CryptoKey> | null = null;
  const key = () =>
    (current ??= keys.load().then(async (stored) => {
      if (stored) return stored;
      const fresh = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await keys.save(fresh);
      return fresh;
    })).catch((e) => {
      current = null;
      throw e;
    });
  return {
    async seal(plain) {
      const iv = random.getRandomValues(new Uint8Array(12));
      const data = new TextEncoder().encode(plain);
      const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, await key(), data));
      return 'g1.' + toBase64(iv) + '.' + toBase64(sealed);
    },
    async open(sealed) {
      const [version, iv, body] = sealed.split('.');
      if (version !== 'g1' || !iv || !body) throw new Error('Unknown record.');
      const stored = await keys.load();
      if (!stored) throw new Error('No device key.');
      const plain = await subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv) }, stored, fromBase64(body));
      return new TextDecoder().decode(plain);
    },
    async destroy() {
      current = null;
      await keys.remove();
    },
  };
}

/**
 * The browser vault, or null where it cannot work (no IndexedDB, or no
 * WebCrypto outside a secure context): drafts then stay in memory.
 */
export function browserOfflineVault(): OfflineVault | null {
  try {
    const factory = globalThis.indexedDB;
    const crypto = globalThis.crypto;
    if (!factory || !crypto?.subtle || !globalThis.isSecureContext) return null;
    const parts = indexedDbParts(factory);
    return sealedVault(parts.records, webCryptoCipher(crypto.subtle, crypto, parts.keys));
  } catch {
    return null;
  }
}
