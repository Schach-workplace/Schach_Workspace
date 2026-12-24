// M7-T07.4: the emoji a person used last and the chosen skin colour. Both stay on the phone.
// Nothing here throws: without the storage of the phone they live until the app closes.
import { useEffect, useSyncExternalStore } from "react";
import { registerScopeReset } from "../../../../../shared/communication/scopeReset";
import { SKIN_TONES, type SkinTone } from "./emojiData";

export const RECENT_LIMIT = 8; // one line of the drawer
export const EMOJI_KEY = "schach.emoji";

export interface EmojiStorage {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}
const phone: EmojiStorage = {
  get: async (key) => (await import("expo-secure-store")).getItemAsync(key),
  set: async (key, value) => (await import("expo-secure-store")).setItemAsync(key, value),
};

export type EmojiView = {
  ready: boolean; // the phone answered
  recent: readonly string[]; // the last one first, with its skin colour
  skin: SkinTone;
};

export class EmojiMemory {
  private view: EmojiView = { ready: false, recent: [], skin: "" };
  private loading: Promise<void> | null = null;
  private skinChosen = false; // before the phone answered
  private cleared = false;
  private lane: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly storage: EmojiStorage = phone) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  readonly read = () => this.view;

  private show(next: Partial<EmojiView>) {
    this.view = { ...this.view, ...next };
    for (const listener of [...this.listeners]) listener();
  }

  /** Asks the phone once. */
  readonly load = (): Promise<void> => {
    this.loading ??= this.storage
      .get(EMOJI_KEY)
      .catch(() => null)
      .then((raw) => {
        const kept = parse(raw);
        const older = this.cleared ? [] : kept.recent.filter((one) => !this.view.recent.includes(one));
        this.show({
          ready: true,
          recent: [...this.view.recent, ...older].slice(0, RECENT_LIMIT),
          skin: this.skinChosen ? this.view.skin : kept.skin,
        });
      });
    return this.loading;
  };

  /** After the answer of the phone, so that nothing it still has gets lost. */
  private save(): Promise<void> {
    this.lane = this.lane
      .then(this.load)
      .then(() => this.storage.set(EMOJI_KEY, JSON.stringify({ recent: this.view.recent, skin: this.view.skin })))
      .catch(() => {});
    return this.lane;
  }

  readonly remember = (emoji: string): Promise<void> => {
    this.show({ recent: [emoji, ...this.view.recent.filter((one) => one !== emoji)].slice(0, RECENT_LIMIT) });
    return this.save();
  };
  readonly chooseSkin = (skin: SkinTone): Promise<void> => {
    this.skinChosen = true;
    this.show({ skin });
    return this.save();
  };
  /** The next person on this phone does not see what was used before. */
  readonly forget = (): Promise<void> => {
    this.cleared = true;
    this.skinChosen = true;
    this.show({ recent: [], skin: "" });
    return this.save();
  };
}

function parse(raw: string | null): Pick<EmojiView, "recent" | "skin"> {
  try {
    const value = JSON.parse(raw ?? "null") as { recent?: unknown; skin?: unknown } | null;
    return {
      recent: Array.isArray(value?.recent) ? value.recent.filter((one): one is string => typeof one === "string") : [],
      skin: SKIN_TONES.find(({ tone }) => tone === value?.skin)?.tone ?? "",
    };
  } catch {
    return { recent: [], skin: "" };
  }
}

/** The memory of the app. */
export const emojiMemory = new EmojiMemory();
registerScopeReset("emoji_recent", (reason) => {
  if (reason === "logout") void emojiMemory.forget();
});

export function useRecentEmoji() {
  const view = useSyncExternalStore(emojiMemory.subscribe, emojiMemory.read);
  useEffect(() => {
    void emojiMemory.load();
  }, []);
  return { ...view, remember: emojiMemory.remember, chooseSkin: emojiMemory.chooseSkin };
}
