// Used by both app.config.ts (Node) and the installed app (Metro).
function stagingOrigin(value) {
  const raw = (value ?? "").trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Set EXPO_PUBLIC_STAGING_SERVER_URL to a dedicated HTTPS staging origin.");
  }
  if (!/^https:\/\/[^/?#@\\\s]+\/?$/i.test(raw) || url.protocol !== "https:" ||
    !url.hostname || url.hostname.replace(/\.+$/, "") === "work.schachengineers.com")
    throw new Error("EXPO_PUBLIC_STAGING_SERVER_URL must be a non-production HTTPS origin without credentials or a path.");
  return url.origin;
}

module.exports = { stagingOrigin };
