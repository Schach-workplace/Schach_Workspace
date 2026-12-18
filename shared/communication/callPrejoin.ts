// Prejoin capability and permission check (Connect 2.0 T029.02): one
// decision for web and native. Pure.

import { insecureContextMessage } from "./readiness";
import type { CallPlatform } from "./callAdaptive";

export type PrejoinPermission = "granted" | "denied" | "prompt" | "unknown";

export interface PrejoinInput {
  kind: string;
  platform: CallPlatform;
  /** Web only: an insecure origin cannot capture media. */
  secureContext?: boolean;
  userMedia?: boolean;
  microphone: PrejoinPermission;
  camera: PrejoinPermission;
  /** Device counts; null when the platform cannot tell before permission. */
  audioInputs: number | null;
  videoInputs: number | null;
  /** false only when the device is known to be offline. */
  online: boolean | null;
  /** The participant can enter with media off if a microphone is unavailable. */
  allowMutedJoin?: boolean;
}

export interface PrejoinResult {
  ok: boolean;
  /** Why joining is not possible now ("" when ok). */
  blocking: string;
  /** Joins, but with audio only, and says why ("" for none). */
  audioOnly: boolean;
  warning: string;
  startMuted?: boolean;
}

function settingsPlace(platform: CallPlatform) {
  return platform === "web" ? "your browser's site settings" : "the device Settings";
}

/** One decision for both clients: what blocks a join and what degrades it. */
export function evaluatePrejoin(input: PrejoinInput): PrejoinResult {
  const block = (blocking: string): PrejoinResult => ({ ok: false, blocking, audioOnly: false, warning: "" });
  if (input.secureContext === false) return block(insecureContextMessage);
  if (input.userMedia === false)
    return block("This browser cannot use your microphone or camera. Update it or use another browser.");
  if (input.online === false)
    return block("You are offline. Connect to Wi-Fi or mobile data, then join the call.");
  if (input.microphone === "denied") {
    if (input.allowMutedJoin) return {
      ok: true, blocking: "", audioOnly: true, startMuted: true,
      warning: `You joined muted. Allow microphone access in ${settingsPlace(input.platform)} to speak.`,
    };
    return block(`Microphone access is off for Workspace. Allow it in ${settingsPlace(input.platform)} to join calls.`);
  }
  // Browsers may list no microphone until permission is granted.
  if (input.audioInputs === 0 && input.microphone === "granted") {
    if (input.allowMutedJoin) return {
      ok: true, blocking: "", audioOnly: true, startMuted: true,
      warning: "You joined muted. Connect a microphone or headset to speak.",
    };
    return block("No microphone was found. Connect a microphone or headset to join the call.");
  }
  if (input.kind !== "video") return { ok: true, blocking: "", audioOnly: false, warning: "" };
  if (input.camera === "denied")
    return {
      ok: true,
      blocking: "",
      audioOnly: true,
      warning: `Camera access is off for Workspace, so you joined with audio only. Allow it in ${settingsPlace(input.platform)} to share video.`,
    };
  if (input.videoInputs === 0)
    return { ok: true, blocking: "", audioOnly: true, warning: "No camera was found, so you joined with audio only." };
  return { ok: true, blocking: "", audioOnly: false, warning: "" };
}
