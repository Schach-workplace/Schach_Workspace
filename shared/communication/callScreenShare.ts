// Screen sharing on the client (Connect 2.0 T032.02/.03), shared by web and
// native: who may share (the join grant's publishable sources), what each
// platform can do, and one controller for a share the person starts and
// stops. A share is only published after the platform's own consent
// (browser picker, Android MediaProjection dialog, iOS broadcast picker),
// and every stop (button, browser bar, system, policy) ends in "idle".

import { classifyMediaError } from "./callDevices";

export type SharePlatform = "web" | "android" | "ios";

/** The token answer's `publish` block (T032; absent from older servers). */
export interface CallPublishGrant {
  sources: string[];
}

export function parsePublishGrant(raw: unknown): CallPublishGrant | null {
  const sources = (raw as { sources?: unknown } | null)?.sources;
  if (!Array.isArray(sources)) return null;
  return { sources: sources.filter((value): value is string => typeof value === "string").slice(0, 8) };
}

/**
 * Whether the grant allows a screen share. An older server sends no list:
 * it granted the screen exactly for video calls.
 */
export function grantAllowsScreenShare(kind: string, grant: CallPublishGrant | null) {
  if (!grant) return kind === "video";
  return grant.sources.includes("screen_share");
}

export interface ShareCapabilityInput {
  platform: SharePlatform;
  kind: string;
  grant: CallPublishGrant | null;
  /** Web: navigator.mediaDevices.getDisplayMedia exists. */
  displayMedia?: boolean;
  /** Web: a phone or tablet browser (no screen capture there). */
  mobileBrowser?: boolean;
  /** Native: the build has the capture service (Android) or extension (iOS). */
  nativeCapture?: boolean;
}

export interface ShareCapability {
  /** Show the share control at all (policy allows it). */
  visible: boolean;
  /** The platform can share now. */
  supported: boolean;
  /** Why it cannot, shown next to the disabled control. */
  limitation: string;
}

export function screenShareCapability(input: ShareCapabilityInput): ShareCapability {
  if (!grantAllowsScreenShare(input.kind, input.grant)) return { visible: false, supported: false, limitation: "" };
  if (input.platform === "web") {
    if (input.mobileBrowser || !input.displayMedia)
      return {
        visible: true,
        supported: false,
        limitation: "This browser cannot share a screen. Use a desktop browser or the Workspace app.",
      };
    return { visible: true, supported: true, limitation: "" };
  }
  if (!input.nativeCapture)
    return {
      visible: true,
      supported: false,
      limitation: "Screen sharing needs the current Workspace app. Update the app to share your screen.",
    };
  return { visible: true, supported: true, limitation: "" };
}

/** Web: a phone or tablet browser, from the user agent data or string. */
export function isMobileBrowser(navigatorLike: { userAgent?: string; userAgentData?: { mobile?: boolean }; maxTouchPoints?: number } | undefined) {
  if (!navigatorLike) return false;
  if (navigatorLike.userAgentData?.mobile) return true;
  const agent = navigatorLike.userAgent ?? "";
  return /Android|iPhone|iPad|iPod|Mobile/i.test(agent);
}

export type ShareStatus = "idle" | "requesting" | "sharing" | "stopping";
export type ShareEndCause = "user" | "system" | "policy";

export interface ShareState {
  status: ShareStatus;
  /** Explanation after a refused or ended share ("" when none). */
  notice: string;
}

export interface ShareIO {
  /**
   * Asks the platform for consent and publishes the share. Resolves once the
   * screen track is published; rejects when the person refused or capture
   * failed. iOS resolves only after the broadcast actually started.
   */
  start(): Promise<void>;
  /** Unpublishes and stops the capture. */
  stop(): Promise<void>;
}

export interface ShareController {
  start(): Promise<void>;
  /** The person pressed "Stop sharing". */
  stop(): Promise<void>;
  /** The capture ended outside the app (browser bar, system, revoked). */
  ended(cause?: Exclude<ShareEndCause, "user">): void;
  /** The share is no longer allowed (left, switched company, policy). */
  revoke(): Promise<void>;
  state(): ShareState;
}

/** Was the error a refusal of the platform's consent? */
export function isShareRefusal(error: unknown) {
  const name = String((error as { name?: unknown } | null)?.name ?? "");
  return name === "NotAllowedError" || name === "AbortError" || classifyMediaError(error) === "denied" || /cancel/i.test(String((error as { message?: unknown } | null)?.message ?? ""));
}

export const SHARE_NOTICES = {
  refused: "Screen sharing did not start because permission was not given. Nothing was shared.",
  ended: "Screen sharing stopped.",
  policy: "Screen sharing stopped because you can no longer share in this call.",
} as const;

/**
 * One share at a time, started and stopped by the person. `allowed()` is
 * read before asking for consent and again after it: when the call, company
 * or policy changed while the picker was open, the new share is stopped at
 * once, so nothing is published without a current grant.
 */
export function createShareController(
  io: ShareIO,
  options: { allowed: () => boolean; onState: (state: ShareState) => void },
): ShareController {
  let current: ShareState = { status: "idle", notice: "" };
  // Read through a function: the status changes across awaits.
  const status = (): ShareStatus => current.status;
  const set = (next: ShareState) => {
    current = next;
    options.onState({ ...next });
  };
  const stopQuietly = async () => {
    try {
      await io.stop();
    } catch {
      /* The track is already gone. */
    }
  };
  return {
    state: () => ({ ...current }),
    async start() {
      if (current.status !== "idle" || !options.allowed()) return;
      set({ status: "requesting", notice: "" });
      try {
        await io.start();
      } catch (error) {
        if (status() !== "requesting") return;
        const message = (error as { message?: unknown } | null)?.message;
        set({
          status: "idle",
          notice: isShareRefusal(error) ? SHARE_NOTICES.refused : `Could not share your screen${message ? `: ${String(message)}` : "."}`,
        });
        return;
      }
      if (status() !== "requesting") {
        // Revoked or ended while the picker was open.
        await stopQuietly();
        return;
      }
      if (!options.allowed()) {
        await stopQuietly();
        set({ status: "idle", notice: SHARE_NOTICES.policy });
        return;
      }
      set({ status: "sharing", notice: "" });
    },
    async stop() {
      if (current.status !== "sharing") return;
      set({ status: "stopping", notice: "" });
      await stopQuietly();
      set({ status: "idle", notice: "" });
    },
    ended(cause = "system") {
      // "stopping": our own stop is unpublishing; it settles the state itself.
      if (current.status === "idle" || current.status === "stopping") return;
      set({ status: "idle", notice: cause === "policy" ? SHARE_NOTICES.policy : SHARE_NOTICES.ended });
    },
    async revoke() {
      if (current.status === "idle") return;
      const wasRequesting = current.status === "requesting";
      set({ status: "idle", notice: SHARE_NOTICES.policy });
      if (!wasRequesting) await stopQuietly();
    },
  };
}

/** The sharer's banner: always shown while sharing, with its stop control. */
export function sharerBanner(status: ShareStatus, platform: SharePlatform): { text: string; stopLabel: string } | null {
  if (status !== "sharing" && status !== "stopping") return null;
  const what = platform === "web" ? "your screen" : "your phone screen";
  return {
    text: `You are sharing ${what} with everyone in the call.`,
    stopLabel: status === "stopping" ? "Stopping…" : "Stop sharing",
  };
}

/**
 * Capture and encoding for a readable shared screen (acceptance: "readable
 * frame"): text-friendly content hint, resolution kept over frame rate,
 * 15 fps. Web captures up to 1080p; phones up to 720p (their screens are
 * small and the encoder is shared with the camera).
 */
export function screenShareSettings(platform: SharePlatform) {
  const phone = platform !== "web";
  const resolution = phone ? { width: 1280, height: 720, frameRate: 15 } : { width: 1920, height: 1080, frameRate: 15 };
  return {
    capture: {
      // Tab or system audio only where the browser offers it; phones share pictures only.
      audio: !phone,
      contentHint: "detail" as const,
      resolution,
      ...(phone ? {} : { selfBrowserSurface: "exclude" as const, surfaceSwitching: "include" as const, systemAudio: "exclude" as const }),
    },
    publish: {
      screenShareEncoding: { maxBitrate: phone ? 1_500_000 : 2_500_000, maxFramerate: 15, priority: "high" as const },
      degradationPreference: "maintain-resolution" as const,
      simulcast: false,
    },
  };
}
