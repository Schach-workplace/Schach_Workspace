// M9-T09.3: how the others will see the person: the camera, or the initials.
import { CameraView } from "expo-camera";
import { StyleSheet, Text, View } from "react-native";
import { Avatar, type Person } from "../../../ui/Avatar";
import { icons } from "../../../ui/icons";
import { color, radius, size, space, stroke, text } from "../../../ui/theme";

const HEIGHT = 212; // only this picture has this height
const FACE = 88; // and only here the initials have this size

export type OwnPictureProps = {
  person: Person;
  camera: boolean; // the camera runs now
  title: string; // without a camera: "Your camera is off"
  detail: string;
};

export function OwnPicture({ person, camera, title, detail }: OwnPictureProps) {
  if (camera) {
    return (
      <View style={[styles.box, styles.picture]}>
        <View accessible accessibilityRole="image" accessibilityLabel="Your camera preview" style={styles.fill}>
          <CameraView facing="front" style={styles.fill} />
        </View>
        <View style={styles.label}>
          <Text style={styles.labelWords}>This is how you look</Text>
        </View>
      </View>
    );
  }
  return (
    <View style={[styles.box, styles.off]}>
      <Avatar person={person} size={FACE} on="call" decorative />
      <View style={styles.line}>
        <icons.cameraOff size={size.fieldIcon} color={color.white} strokeWidth={stroke.icon} />
        <Text style={styles.title}>{title}</Text>
      </View>
      <Text style={styles.detail}>{detail}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { minHeight: HEIGHT, borderRadius: radius.callTile, backgroundColor: color.tileDark, overflow: "hidden" },
  picture: { height: HEIGHT },
  fill: { flex: 1 },
  off: { padding: space.wide, alignItems: "center", justifyContent: "center", gap: space.near },
  line: { flexDirection: "row", alignItems: "center", gap: space.sm },
  title: { ...text.workTitle, flexShrink: 1, color: color.white },
  detail: { ...text.note, color: color.onBarSub, textAlign: "center" },
  label: {
    position: "absolute",
    left: space.near,
    bottom: space.near,
    maxWidth: "90%",
    paddingVertical: space.xs,
    paddingHorizontal: space.near,
    borderRadius: radius.chip,
    backgroundColor: color.notice,
  },
  labelWords: { ...text.metaStrong, color: color.white },
});
