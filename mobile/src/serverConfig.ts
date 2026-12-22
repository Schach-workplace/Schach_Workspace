import { stagingOrigin } from "./stagingOrigin";

// Distribution builds bake in the single company server through
// EXPO_PUBLIC_SERVER_URL (eas.json build profiles). Expo inlines
// process.env.EXPO_PUBLIC_* at bundle time, so keep this literal access.
// Origin validation (HTTPS in release, no credentials or path) stays in the client.
export function configuredServer(): string {
  if (isStagingBuild()) return stagingOrigin(process.env.EXPO_PUBLIC_STAGING_SERVER_URL);
  return (process.env.EXPO_PUBLIC_SERVER_URL ?? "").trim();
}

export function isStagingBuild(): boolean {
  return process.env.EXPO_PUBLIC_STAGING_BUILD === "1";
}

export function expoGoServerPinned(): boolean {
  return process.env.EXPO_PUBLIC_EXPO_GO_SERVER_PIN === "1";
}
