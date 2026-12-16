// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { indexedDbParts, webCryptoCipher } from './offlineVault';
import { sealedVault } from '../../../shared/communication/offlineVault';

/** Just enough IndexedDB for the adapter: stores, put/get/delete/clear, commits. */
function fakeIndexedDb() {
  const stores = new Map<string, Map<string, unknown>>();
  const later = (fn: () => void) => setTimeout(fn, 0);
  const request = <T,>(value: () => T) => {
    const r: { result?: T; error: null; onsuccess?: () => void; onerror?: () => void } = { error: null };
    later(() => {
      r.result = value();
      r.onsuccess?.();
    });
    return r;
  };
  const db = {
    objectStoreNames: { contains: (n: string) => stores.has(n) },
    createObjectStore: (n: string) => stores.set(n, new Map()),
    transaction(name: string) {
      const data = stores.get(name)!;
      const tx: { oncomplete?: () => void; onabort?: () => void; onerror?: () => void; error: null; objectStore: () => unknown } = {
        error: null,
        objectStore: () => ({
          get: (k: string) => request(() => data.get(k)),
          put: (v: unknown, k: string) => request(() => void data.set(k, v)),
          delete: (k: string) => request(() => void data.delete(k)),
          clear: () => request(() => data.clear()),
        }),
      };
      later(() => later(() => tx.oncomplete?.()));
      return tx;
    },
  };
  const factory = {
    open() {
      const r: { result: typeof db; onupgradeneeded?: () => void; onsuccess?: () => void } = { result: db };
      later(() => {
        if (!stores.size) r.onupgradeneeded?.();
        r.onsuccess?.();
      });
      return r;
    },
  };
  return { factory: factory as unknown as IDBFactory, stores };
}

describe('browser offline vault (T024.02)', () => {
  it('seals records with a non-extractable AES-GCM key and crypto-shreds on wipe', async () => {
    const { factory, stores } = fakeIndexedDb();
    const parts = indexedDbParts(factory);
    const cipher = webCryptoCipher(globalThis.crypto.subtle, globalThis.crypto, parts.keys);
    const vault = sealedVault(parts.records, cipher);
    await vault.write('scope-1', 'Quarterly zirconledger');
    await vault.write('scope-1', 'Quarterly zirconledger, edited');
    expect(await vault.read('scope-1')).toBe('Quarterly zirconledger, edited');
    const sealed = [...stores.get('records')!.values()].join('\n');
    expect(sealed).not.toContain('zirconledger');
    const key = stores.get('keys')!.get('device') as CryptoKey;
    expect(key.extractable).toBe(false);
    expect(key.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
    // Two seals of the same text differ (fresh IV per record).
    expect(await cipher.seal('same')).not.toBe(await cipher.seal('same'));
    // A copied record cannot be opened after the key is destroyed.
    const copy = [...stores.get('records')!.entries()];
    await vault.wipe();
    expect(stores.get('records')!.size).toBe(0);
    expect(stores.get('keys')!.size).toBe(0);
    for (const [k, v] of copy) stores.get('records')!.set(k, v);
    expect(await sealedVault(parts.records, cipher).read('scope-1')).toBe(null);
    // A new key is created for the next write.
    await vault.write('scope-1', 'after wipe');
    expect(await vault.read('scope-1')).toBe('after wipe');
  });

  it('refuses a tampered record', async () => {
    const { factory } = fakeIndexedDb();
    const parts = indexedDbParts(factory);
    const cipher = webCryptoCipher(globalThis.crypto.subtle, globalThis.crypto, parts.keys);
    const sealed = await cipher.seal('text');
    const [v, iv, body] = sealed.split('.');
    const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
    bytes[0] ^= 1;
    const tampered = [v, iv, btoa(String.fromCharCode(...bytes))].join('.');
    await expect(cipher.open(tampered)).rejects.toBeTruthy();
    expect(await cipher.open(sealed)).toBe('text');
  });
});
