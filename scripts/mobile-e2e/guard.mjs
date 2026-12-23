// Safety for all scripts of the local test server: only this computer, only the demo database.

export const SERVER_URL = "http://127.0.0.1:18080";
export const PROXY_URL = "http://127.0.0.1:18090";
export const FOUNDER = { email: "founder@schach.demo", id: "u-founder" };
export const COMPANIES = { schach: "c-schach", meridian: "c-meridian" };

export class Refused extends Error {}

const LOCAL_HOSTS = ["127.0.0.1", "localhost"];

/** Gives the address back without a path, or stops with a clear text. */
export function assertLocalTarget(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Refused("Refused: the server address is not a valid address. Only http://127.0.0.1 or http://localhost is allowed.");
  }
  if (url.protocol !== "http:" || url.username || url.password || !LOCAL_HOSTS.includes(url.hostname)) {
    // Never show a user name or password that may be part of the address.
    throw new Refused(
      `Refused: ${url.protocol}//${url.hostname} is not the test server on this computer. Only http://127.0.0.1 or http://localhost is allowed.`,
    );
  }
  return url.origin;
}

/** The signed-in demo founder proves that this is the demo database. */
export function assertDemoSession(session) {
  const companies = (session?.companies ?? []).map((company) => company.id);
  const demo = session?.user?.id === FOUNDER.id && Object.values(COMPANIES).every((id) => companies.includes(id));
  if (!demo) {
    throw new Refused("Refused: this server does not have the fictional demo people and companies. Nothing was changed.");
  }
}
