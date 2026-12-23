// M2-T07.1 (D-SHELL-04): the app opens the company that was open last, for each
// person on this phone. Only the ID is kept, no name. It is a wish, never a
// right: the company opens only if the session of the server still lists it.

/** Small values in the Keychain or Keystore. */
export interface PhoneValues {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

/** expo-secure-store, loaded at the first use. */
export const phoneValues: PhoneValues = {
  get: async (key) => (await import("expo-secure-store")).getItemAsync(key),
  set: async (key, value) => (await import("expo-secure-store")).setItemAsync(key, value),
};

export const lastCompanyKey = (userId: string) => "schach.company." + userId;

/**
 * The company to open: the one that is open now, else the last one, else the
 * first of the list, else "".
 */
export function companyToOpen(
  companies: readonly { id: string }[],
  { open, last }: { open?: string; last?: string | null },
): string {
  const has = (id: string | null | undefined) => !!id && companies.some((company) => company.id === id);
  if (has(open)) return open!;
  if (has(last)) return last!;
  return companies[0]?.id ?? "";
}

/** Reading and keeping never fail: without the value the first company opens. */
export class LastCompany {
  private lane: Promise<void> = Promise.resolve();

  constructor(private readonly values: PhoneValues = phoneValues) {}

  /** After the switch, in the order of the switches. */
  remember(userId: string, companyId: string): Promise<void> {
    if (!userId || !companyId) return Promise.resolve();
    this.lane = this.lane.then(() => this.values.set(lastCompanyKey(userId), companyId)).catch(() => {});
    return this.lane;
  }

  async read(userId: string): Promise<string | null> {
    if (!userId) return null;
    await this.lane;
    try {
      return await this.values.get(lastCompanyKey(userId));
    } catch {
      return null;
    }
  }
}

export const lastCompany = new LastCompany();
