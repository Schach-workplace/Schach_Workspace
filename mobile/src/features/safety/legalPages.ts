// The public pages of the website, open for everybody without sign-in.
import { Linking } from "react-native";
import { client } from "../../client";

const PAGES = { privacy: "/privacy.html", terms: "/terms.html" } as const;
export type LegalPage = keyof typeof PAGES;

export const legalAddress = (page: LegalPage) => client.endpoint + PAGES[page];
/** false: the phone has no app that opens a website. */
export const openLegalPage = (page: LegalPage) =>
  Linking.openURL(legalAddress(page)).then(
    () => true,
    () => false,
  );
