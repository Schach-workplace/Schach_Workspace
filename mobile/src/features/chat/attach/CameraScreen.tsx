import { CameraView, useCameraPermissions } from "expo-camera";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ActivityIndicator, AppState, Keyboard, Linking, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePressOnce } from "../../../ui/Button";
import { icons, type AppIcon } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { PermissionCard } from "../../../ui/PermissionCard";
import { border, color, radius, size, space, stroke } from "../../../ui/theme";
import { useBackKey } from "../viewer/useBackKey";
import { askSystem } from "../../shell/systemQuestion";

export type CameraScreenProps = {
  onPhoto: (uri: string) => Promise<void> | void;
  onPhotos: () => void; // the photos of the phone
  onClose: () => void;
};

// Takes one photo for the chat. It lies over the whole page
export function CameraScreen({ onPhoto, onPhotos, onClose }: CameraScreenProps) {
  useBackKey(onClose);
  const say = useMessage();
  const { top, bottom } = useSafeAreaInsets();
  const [permission, ask, look] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [front, setFront] = useState(false);
  const [flash, setFlash] = useState(false);
  const [ready, setReady] = useState(false);
  const [taking, setTaking] = useState(false);

  useEffect(() => Keyboard.dismiss(), []);
  // The phone asks once by itself. After a "no" the card says where to turn it on
  const [asked, setAsked] = useState(false);
  const mayAsk = !!permission && !permission.granted && permission.canAskAgain && !asked;
  const askOnce = useEffectEvent(() => {
    void askSystem(ask)
      .catch(() => undefined)
      .then(() => setAsked(true));
  });
  useEffect(() => {
    if (mayAsk) askOnce();
  }, [mayAsk]);
  // The person can come back from Settings with the camera on
  const lookAgain = useEffectEvent(() => void look());
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") lookAgain();
    });
    return () => listener.remove();
  }, []);

  async function take() {
    if (!ready || taking) return;
    setTaking(true);
    try {
      const photo = await camera.current?.takePictureAsync({ quality: 0.9 });
      if (photo) await onPhoto(photo.uri);
    } catch {
      say({ kind: "failed", title: "The photo did not work", detail: "Try again." });
    } finally {
      setTaking(false);
    }
  }
  const shoot = usePressOnce(() => void take(), taking);

  const on = !!permission?.granted;
  return (
    <View testID="chat-camera" style={styles.stage}>
      {on ? (
        <CameraView
          ref={camera}
          style={StyleSheet.absoluteFill}
          facing={front ? "front" : "back"}
          flash={flash ? "on" : "off"}
          onCameraReady={() => setReady(true)}
          onMountError={() => say({ kind: "failed", title: "The camera did not start", detail: "Close it and try again." })}
        />
      ) : null}
      <View style={[styles.top, { paddingTop: Math.max(top + space.sm, TOP) }]}>
        <RoundButton icon={icons.close} label="Close camera" onPress={onClose} />
        {on ? (
          // The theme has no icon for "flash is on" yet: the light bulb stands in for it
          <RoundButton
            icon={flash ? icons.emojiObjects : icons.flashOff}
            label={flash ? "Flash is on. Turn off" : "Flash is off. Turn on"}
            onPress={() => setFlash(!flash)}
          />
        ) : null}
      </View>

      <View style={styles.middle} pointerEvents="box-none">
        {on ? (
          <View style={styles.frame} pointerEvents="none">
            <View style={[styles.corner, styles.topLeft]} />
            <View style={[styles.corner, styles.topRight]} />
            <View style={[styles.corner, styles.bottomLeft]} />
            <View style={[styles.corner, styles.bottomRight]} />
          </View>
        ) : permission && !mayAsk ? (
          <PermissionCard
            icon={icons.cameraOff}
            title="The camera is off for this app"
            detail="Turn it on in Settings to take a photo. You can still open your photos."
            onOpenSettings={() => void Linking.openSettings()}
          />
        ) : (
          <ActivityIndicator size="large" color={color.white} accessibilityLabel="Starting the camera" />
        )}
      </View>

      <View style={[styles.bar, { paddingBottom: Math.max(bottom + space.sm, BAR_BOTTOM) }]}>
        <RoundButton icon={icons.pictures} label="Open photos" onPress={onPhotos} />
        {on ? (
          <>
            <Pressable
              onPress={shoot}
              accessibilityRole="button"
              accessibilityLabel={taking ? "Taking the photo" : "Take photo"}
              aria-busy={taking}
              testID="camera-take"
              style={({ pressed }) => [styles.shutter, pressed && styles.pressed]}
            >
              <View style={styles.shutterInside}>{taking ? <ActivityIndicator color={color.ink} /> : null}</View>
            </Pressable>
            <RoundButton
              icon={icons.switchCamera}
              label="Switch camera"
              onPress={() => {
                setReady(false);
                setFront(!front);
              }}
            />
          </>
        ) : null}
      </View>
    </View>
  );
}

function RoundButton({ icon: Icon, label, onPress }: { icon: AppIcon; label: string; onPress: () => void }) {
  const press = usePressOnce(onPress);
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.round, pressed && styles.pressed]}
    >
      <Icon size={ROUND_ICON} color={color.white} strokeWidth={stroke.icon} />
    </Pressable>
  );
}

// Only this page has these sizes
const TOP = 46;
const BAR_BOTTOM = 34;
const ROUND_ICON = 27;
const FRAME = 300;
const CORNER = 38;
const SHUTTER = 82;
const RING = 5;

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: color.photoStage },
  top: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: space.md },
  middle: { flex: 1, justifyContent: "center", paddingHorizontal: 36 },
  frame: { height: FRAME, maxHeight: "100%" },
  corner: { position: "absolute", width: CORNER, height: CORNER, borderColor: color.white },
  topLeft: { top: 0, left: 0, borderTopWidth: border.callTile, borderLeftWidth: border.callTile },
  topRight: { top: 0, right: 0, borderTopWidth: border.callTile, borderRightWidth: border.callTile },
  bottomLeft: { bottom: 0, left: 0, borderBottomWidth: border.callTile, borderLeftWidth: border.callTile },
  bottomRight: { bottom: 0, right: 0, borderBottomWidth: border.callTile, borderRightWidth: border.callTile },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 22,
    paddingHorizontal: 26,
    backgroundColor: color.notice,
  },
  round: {
    width: size.cameraButton,
    height: size.cameraButton,
    borderRadius: radius.pill,
    backgroundColor: color.onCamera,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.7 },
  shutter: {
    width: SHUTTER,
    height: SHUTTER,
    padding: RING,
    borderWidth: RING,
    borderColor: color.white,
    borderRadius: radius.pill,
  },
  shutterInside: {
    flex: 1,
    borderRadius: radius.pill,
    backgroundColor: color.white,
    alignItems: "center",
    justifyContent: "center",
  },
});
