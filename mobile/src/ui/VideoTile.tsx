import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Avatar } from "./Avatar";
import { CallCircles, type CallPerson } from "./CallerCard";
import { icons } from "./icons";
import { avatar, border, color, keepsSize, motion,radius, size, space, stroke, text } from "./theme";
import { useTextSize } from "./useMotion";

// full: fills the place the screen gives. small: in the strip beside a shared screen.
// own: my picture, 112 x 150, over the picture of the other person.
export type VideoTileSize = "full" | "small" | "own";

export type VideoTileProps = {
  person: CallPerson;
  video?: ReactNode; // the live picture, it fills the tile. Leave it out when the camera is off
  speaking?: boolean;
  muted?: boolean;
  pinned?: boolean;
  onPress?: () => void;
  spokenAction?: string; // what a tap does
  you?: boolean;
  ringing?: boolean; // called, not here yet
  weakNetwork?: boolean;
  tileSize?: VideoTileSize;
  style?: StyleProp<ViewStyle>; // place and size
  testID?: string;
};

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

// One person in a call. Every state has a sign and a word, on the tile or for the screen reader.
export function VideoTile({
  person,
  video,
  speaking = false,
  muted = false,
  pinned = false,
  onPress,
  you = false,
  spokenAction = you ? "Turn your camera on or off" : "Open options",
  ringing = false,
  weakNetwork = false,
  tileSize = "full",
  style,
  testID,
}: VideoTileProps) {
  const { large } = useTextSize();
  const cameraOn = video !== undefined && video !== null && video !== false;
  const heard = speaking && !muted && !ringing;
  const small = tileSize !== "full";
  const circle = small ? avatar.callSmall : avatar.callTile;
  const Microphone = heard ? icons.speaking : muted ? icons.micOff : icons.micOn;

  // On a small tile there is only room for the name; the sign and the white edge show who speaks
  const shown = [
    you ? "You" : firstName(person.name),
    ringing && "ringing",
    heard && !small && "speaking",
    pinned && "pinned",
    weakNetwork && "weak network",
  ];
  const spoken = [
    you ? "You" : person.name,
    ...(ringing
      ? ["ringing"]
      : [heard && "speaking", muted ? "mic off" : "mic on", cameraOn ? "camera on" : "camera off"]),
    pinned && "pinned",
    weakNetwork && "weak network",
  ];
  const label = spoken.filter(Boolean).join(", ");
  const tone = cameraOn ? color.tileLight : color.tileDark;
  const look = [
    styles.tile,
    { backgroundColor: tone, borderColor: heard ? color.white : tone },
    tileSize === "own" && styles.own,
    tileSize === "own" && large && styles.ownLarge,
    style,
  ];

  const inside = (
    <>
      <View aria-hidden pointerEvents="none" style={StyleSheet.absoluteFill}>
        {cameraOn ? (
          video
        ) : (
          <View style={styles.noVideo}>
            <View>
              {ringing ? <CallCircles box={circle} count={2} time={motion.ringSmall} /> : null}
              <Avatar person={person} size={circle} />
            </View>
          </View>
        )}
      </View>
      <View pointerEvents="none" style={styles.foot}>
        <View style={[styles.name, large && styles.nameLarge]}>
          {ringing ? null : <Microphone size={size.metaIcon} color={color.white} strokeWidth={stroke.icon} style={keepsSize} />}
          {weakNetwork ? <icons.noSignal size={size.metaIcon} color={color.white} strokeWidth={stroke.icon} style={keepsSize} /> : null}
          <Text style={styles.nameWords}>{shown.filter(Boolean).join(", ")}</Text>
        </View>
      </View>
    </>
  );

  if (!onPress) {
    return (
      <View accessible accessibilityRole="image" accessibilityLabel={label} testID={testID} style={look}>
        {inside}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${spokenAction}`}
      testID={testID}
      style={look}
    >
      {inside}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The edge is always there, so the picture keeps its size when somebody speaks
  tile: { overflow: "hidden", borderWidth: border.callTile, borderRadius: radius.callTile },
  own: {
    width: size.ownVideoWidth,
    height: size.ownVideoHeight,
    outlineWidth: 3,
    outlineStyle: "solid",
    outlineColor: color.bar,
  },
  // Room for "You" beside its sign
  ownLarge: { width: size.ownVideoWidth * 1.3, height: size.ownVideoHeight * 1.3 },
  noVideo: { flex: 1, alignItems: "center", justifyContent: "center" },
  foot: { position: "absolute", left: space.sm, right: space.sm, bottom: space.sm, alignItems: "flex-start" },
  name: {
    maxWidth: "100%",
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radius.chip,
    backgroundColor: color.notice,
    flexDirection: "row",
    alignItems: "center",
    gap: space.snug,
  },
  // The words get the whole width under the signs
  nameLarge: { flexDirection: "column", alignItems: "flex-start", gap: 0 },
  nameWords: { ...text.metaStrong, flexShrink: 1, color: color.white },
});
