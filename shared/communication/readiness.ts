// Server-reported communication readiness and client capability preflight.
// An unknown or unreadable readiness response never blocks a client: the
// server endpoints remain fail-closed and their errors are still shown.

export type ReadinessReason = "not_configured" | "unreachable";
export interface FeatureReadiness {
  available: boolean;
  reason?: ReadinessReason;
}
export interface CommunicationReadiness {
  ready: boolean;
  features: {
    calls: FeatureReadiness;
    mediaScanning: FeatureReadiness;
    pushAlerts: FeatureReadiness & { android: boolean; ios: boolean };
  };
}
export type ReadinessFeature = keyof CommunicationReadiness["features"];

export function readinessPath(company: string) {
  return `/companies/${encodeURIComponent(company)}/communication/readiness`;
}

function feature(raw: unknown): FeatureReadiness | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as { available?: unknown; reason?: unknown };
  if (typeof value.available !== "boolean") return null;
  const reason =
    value.reason === "not_configured" || value.reason === "unreachable" ? value.reason : undefined;
  return reason ? { available: value.available, reason } : { available: value.available };
}

export function parseCommunicationReadiness(raw: unknown): CommunicationReadiness | null {
  if (!raw || typeof raw !== "object") return null;
  const features = (raw as { features?: unknown }).features;
  if (!features || typeof features !== "object") return null;
  const source = features as Record<string, unknown>;
  const calls = feature(source.calls);
  const mediaScanning = feature(source.mediaScanning);
  const push = feature(source.pushAlerts);
  if (!calls || !mediaScanning || !push) return null;
  const platforms = source.pushAlerts as { android?: unknown; ios?: unknown };
  return {
    ready: (raw as { ready?: unknown }).ready === true,
    features: {
      calls,
      mediaScanning,
      pushAlerts: { ...push, android: platforms.android === true, ios: platforms.ios === true },
    },
  };
}

const unavailableCopy: Record<ReadinessFeature, Record<ReadinessReason, string>> = {
  calls: {
    not_configured: "Calling is not set up on this server yet. Ask your workspace operator to configure it.",
    unreachable: "The calling service is not responding right now. Try again shortly.",
  },
  mediaScanning: {
    not_configured:
      "Attachments are unavailable: this server has no file scanner configured. Ask your workspace operator to set it up.",
    unreachable: "The file scanner is not responding right now, so attachments cannot be checked. Try again shortly.",
  },
  pushAlerts: {
    not_configured: "Push alerts are not set up on this server. Open Workspace to see new activity.",
    unreachable: "Push alerts are not reachable right now. Open Workspace to see new activity.",
  },
};

/** Explanation for an unavailable feature, or "" when available or unknown. */
export function featureUnavailableMessage(
  readiness: CommunicationReadiness | null | undefined,
  name: ReadinessFeature,
) {
  const value = readiness?.features[name];
  if (!value || value.available) return "";
  return unavailableCopy[name][value.reason ?? "not_configured"];
}

export interface BrowserCapabilities {
  secureContext: boolean;
  userMedia: boolean;
  mediaRecorder: boolean;
  digest: boolean;
}

interface CapabilityScope {
  isSecureContext?: boolean;
  navigator?: { mediaDevices?: { getUserMedia?: unknown } };
  MediaRecorder?: unknown;
  crypto?: { subtle?: { digest?: unknown } };
}

export function browserCapabilities(scope: CapabilityScope = globalThis as CapabilityScope): BrowserCapabilities {
  return {
    // Only an explicit false proves an insecure origin. Engines without the
    // flag fall through to the API checks, which are absent on insecure origins.
    secureContext: scope.isSecureContext !== false,
    userMedia: typeof scope.navigator?.mediaDevices?.getUserMedia === "function",
    mediaRecorder: typeof scope.MediaRecorder === "function",
    digest: typeof scope.crypto?.subtle?.digest === "function",
  };
}

export type BrowserCapture = "call" | "voiceNote" | "attachment";

export const insecureContextMessage =
  "Calls, voice notes and attachments need a secure HTTPS connection. Open Workspace from its secure https:// address.";

/** Explanation for why this browser cannot run the action, or "" when it can. */
export function browserPreflightMessage(capabilities: BrowserCapabilities, action: BrowserCapture) {
  if (!capabilities.secureContext) return insecureContextMessage;
  if (action === "attachment")
    return capabilities.digest ? "" : "This browser cannot prepare attachments. Update it or use another browser.";
  if (!capabilities.userMedia)
    return "This browser cannot use your microphone or camera. Update it or use another browser.";
  if (action === "voiceNote" && !capabilities.mediaRecorder)
    return "This browser cannot record voice notes. Update it or use another browser.";
  return "";
}
