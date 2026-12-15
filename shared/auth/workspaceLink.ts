export function workspaceLinkToken(link: string, server: string, route: "invitation" | "reset-password") {
  try {
    const url = new URL(link.trim());
    if (!["http:", "https:"].includes(url.protocol) || url.origin !== new URL(server.trim()).origin ||
        url.username || url.password || url.pathname !== "/" || url.search) return "";
    const prefix = `#/${route}?token=`;
    const token = url.hash.startsWith(prefix) ? url.hash.slice(prefix.length) : "";
    return /^[a-f0-9]{64}$/.test(token) ? token : "";
  } catch {
    return "";
  }
}
