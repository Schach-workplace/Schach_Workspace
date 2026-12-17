// Connect 2.0 T056: what this client tells the server about itself, so a
// release can require a minimum client. It names the platform, the app
// version and a capability number; never a person, device, OS build or
// session. Builds that send nothing count as "old" (capability 0).
//
//   X-Schach-Client: web/1.1.0 cap=1
//
// A browser cannot set headers on a WebSocket, so the web client also sends
// the same text as the `client` query value of the v2 stream.

/**
 * Raise this when a release needs to tell newer clients from older ones.
 * 1: speaks the v2 stream and falls back to v1 also after it was open.
 * Keep it in step with releaseClientCapability on the server.
 */
export const CONNECT_CLIENT_CAPABILITY = 1;

export const CLIENT_HEADER = "X-Schach-Client";

export type ClientPlatform = "web" | "ios" | "android";

export function clientInfo(platform: ClientPlatform, version: string): string {
  const numeric = /^\d{1,4}(\.\d{1,4}){0,3}/.exec(version)?.[0] ?? "0";
  return `${platform}/${numeric} cap=${CONNECT_CLIENT_CAPABILITY}`;
}

/**
 * The header for a request, or nothing for a cross-origin browser request:
 * there it would force a CORS preflight that an older server refuses.
 */
export function clientHeaders(info: string, sameOrigin: boolean): Record<string, string> {
  return sameOrigin ? { [CLIENT_HEADER]: info } : {};
}
