// The old share button. What it does lives in features/calls/engine/useScreenShare.ts.
import { createContext, createElement, useContext, type ReactNode } from "react";
import { Box, Text } from "../../GluestackUI";
import { Action } from "../../ConnectUI";
import { useScreenShare, type ScreenShare, type ScreenShareOptions } from "../../features/calls/engine/useScreenShare";

export { BROADCAST_START_TIMEOUT_MS } from "../../features/calls/engine/useScreenShare";
export type ShareProps = ScreenShareOptions;

/** The share button with an always-visible stop. */
export function NativeShareControl(props: ShareProps) {
  const session = useContext(ShareSession);
  return session ? <ShareView share={session} /> : <OwnShare {...props} />;
}

export const ShareSession = createContext<ScreenShare | null>(null);

/**
 * T041.01: keeps the share for the whole call, so it survives the call screen
 * being minimized (people share another screen of this app too). Around both
 * the call screen and the mini-player, inside the LiveKit room.
 */
export function NativeShareSession({ children, ...props }: ShareProps & { children: ReactNode }) {
  return <ShareSession.Provider value={useScreenShare(props)}>{children}</ShareSession.Provider>;
}

/** The sharer's banner with "Stop sharing", shown only while sharing (mini-player). */
export function NativeShareBanner() {
  const share = useContext(ShareSession);
  return share ? <ShareBanner share={share} /> : null;
}

function OwnShare(props: ShareProps) {
  return <ShareView share={useScreenShare(props)} />;
}

function ShareBanner({ share: { banner, controller, state } }: { share: ScreenShare }) {
  if (!banner) return null;
  return (
    <Box style={styles.banner} accessibilityLiveRegion="polite">
      <Text style={styles.bannerText}>{banner.text}</Text>
      <Action
        title={banner.stopLabel}
        disabled={state.status === "stopping"}
        onPress={() => void controller.stop()}
      />
    </Box>
  );
}

function ShareView({ share }: { share: ScreenShare }) {
  const { capability, connected, controller, state, Picker, pickerRef, banner } = share;
  if (!capability.visible) return null;
  return (
    <Box style={styles.share}>
      {Picker && createElement(Picker, { ref: pickerRef, style: styles.picker })}
      {banner ? (
        <ShareBanner share={share} />
      ) : (
        <Action
          title={state.status === "requesting" ? "Waiting for permission…" : "Share screen"}
          disabled={!capability.supported || !share.pickerReady || !connected || state.status !== "idle"}
          onPress={() => void controller.start()}
        />
      )}
      {!!share.guidance && <Text style={styles.meta}>{share.guidance}</Text>}
      {!!capability.limitation && <Text style={styles.meta}>{capability.limitation}</Text>}
      {!!state.notice && (
        <Text style={styles.meta} accessibilityLiveRegion="polite">
          {state.notice}
        </Text>
      )}
    </Box>
  );
}

const styles = {
  share: { gap: 6 },
  picker: { width: 1, height: 1, opacity: 0, position: "absolute" },
  banner: { gap: 6, padding: 10, borderRadius: 10, backgroundColor: "#7F1D1D" },
  bannerText: { color: "#FFFFFF", textAlign: "center" },
  meta: { color: "#D7DFD9", textAlign: "center" },
} as const;
