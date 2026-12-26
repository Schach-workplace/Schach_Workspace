type Now = {
  session: { companies: readonly unknown[] } | null;
  /** The access in the company is checked, and the app is in front. */
  foreground: boolean;
  /** Signed in, and the app is in front. */
  appActive: boolean;
};

/** A person without a company has no access that could be checked, but still has to hear "Invitation declined". */
export function messagesShown({ session, foreground, appActive }: Now) {
  return foreground || (appActive && !!session && !session.companies.length);
}
