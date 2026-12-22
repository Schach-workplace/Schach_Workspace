import { workspaceLinkToken } from "../../shared/auth/workspaceLink";
import { configuredServer } from "./serverConfig";

type AccessLink = { request: string; link: string; route: "invitation" | "reset-password" };
let pending: AccessLink | undefined;
let sequence = 0;

// Expo Router receives only a transient request number, never the credential.
export function routeAccessLink(path: string) {
  if (!path.includes("/access-link")) return path;
  pending = undefined;
  try {
    const url = new URL(path);
    const server = configuredServer();
    if (process.env.EXPO_PUBLIC_ACCESS_LINKS !== "1" || url.protocol !== "https:" ||
      url.pathname !== "/access-link" || url.search || url.username || url.password) return "/login";
    const link = url.origin + "/" + url.hash;
    for (const route of ["invitation", "reset-password"] as const) {
      if (!workspaceLinkToken(link, server, route)) continue;
      const request = String(++sequence);
      pending = { request, link, route };
      setTimeout(() => { if (pending?.request === request) pending = undefined; }, 60_000);
      return "/login?accessLink=" + request;
    }
  } catch {
    // Malformed credentials must never appear in an error, log or route.
  }
  return "/login";
}

export function consumeAccessLink(request: string, server: string) {
  if (!pending || pending.request !== request) return;
  const received = pending;
  pending = undefined;
  if (workspaceLinkToken(received.link, server, received.route)) return received;
}
