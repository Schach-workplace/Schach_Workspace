// What this person stored: the sums, and the list in parts. The server is asked again after something was deleted.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  storageItemKey,
  storageItemPath,
  storagePath,
  type StorageItem,
  type StorageKind,
  type StoragePage,
  type StorageSort,
} from "../../../../../shared/communication/storage";
import { client } from "../../../client";

export type StorageChoice = { kind: StorageKind | ""; sort: StorageSort };

export function useMyStorage(company: string) {
  const [choice, setChoice] = useState<StorageChoice>({ kind: "", sort: "new" });
  const [sums, setSums] = useState<Omit<StoragePage, "items" | "nextOffset"> | null>(null);
  const [items, setItems] = useState<StorageItem[]>([]);
  const [next, setNext] = useState<number | undefined>();
  const [state, setState] = useState<"loading" | "more" | "ready" | "failed">("loading");
  const asked = useRef(0);
  const root = `/companies/${encodeURIComponent(company)}`;

  async function load(wanted: StorageChoice, offset = 0) {
    const mine = ++asked.current;
    const { generation } = client;
    const current = () => mine === asked.current && generation === client.generation;
    try {
      const page = await client.request<StoragePage>(root + storagePath({ ...wanted, offset }));
      if (!current()) return;
      setSums({ limitBytes: page.limitBytes, usedBytes: page.usedBytes, kinds: page.kinds });
      setItems((old) => {
        if (!offset) return page.items;
        const known = new Set(old.map(storageItemKey));
        return [...old, ...page.items.filter((item) => !known.has(storageItemKey(item)))];
      });
      setNext(page.nextOffset);
      setState("ready");
    } catch {
      if (current()) setState("failed");
    }
  }
  function read(wanted: StorageChoice, offset = 0) {
    setState(offset ? "more" : "loading");
    return load(wanted, offset);
  }
  // The state begins with "loading"
  const start = useEffectEvent(() => void load(choice));
  useEffect(() => {
    let here = true;
    void Promise.resolve().then(() => here && start());
    return () => {
      here = false;
      asked.current += 1;
    };
  }, []);

  return {
    choice,
    sums,
    items,
    state,
    more: next !== undefined,
    choose(change: Partial<StorageChoice>) {
      const wanted = { ...choice, ...change };
      setChoice(wanted);
      setItems([]);
      setNext(undefined);
      void read(wanted);
    },
    loadMore: () => void read(choice, next),
    readAgain: () => read(choice),
    /** One after the other. Answers what did not work, and why; the list is read again in every case. */
    async remove(chosen: readonly StorageItem[]) {
      const kept: StorageItem[] = [];
      let error: unknown;
      for (const item of chosen) {
        try {
          await client.request(root + storageItemPath(item), "DELETE");
        } catch (failure) {
          // Gone already, for example from the other device: that is what the person wanted
          if ((failure as { status?: number } | null)?.status === 404) continue;
          kept.push(item);
          error = failure;
        }
      }
      await read(choice);
      return { kept, error };
    },
    notes: (path: string) => client.request<unknown>(root + path),
    root,
  };
}
