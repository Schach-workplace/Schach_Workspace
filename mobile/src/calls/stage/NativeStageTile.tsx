import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import { VideoTrack, isTrackReference, type TrackReferenceOrPlaceholder } from "@livekit/react-native";
import { Box, Pressable, Text } from "../../GluestackUI";
import type { CallConnectionQuality } from "../../../../shared/communication/callAdaptive";
import { initials, type StagePerson } from "../../../../shared/communication/callLayout";
import { tileNote } from "../../../../shared/communication/callStage";
import { qualityIndicator } from "../../../../shared/communication/callVideo";
import { colors, metrics, space } from "../../mobileTheme";

/** A person's video (or shared screen), or their initials and why there is no video. */
export function NativeStageVideo({
  person,
  trackRef,
  showVideo,
  facing,
  layered = false,
}: {
  person: StagePerson;
  trackRef: TrackReferenceOrPlaceholder;
  showVideo: boolean;
  facing: "user" | "environment";
  /** Drawn above another video. */
  layered?: boolean;
}) {
  const note = tileNote(person, showVideo);
  // A video that just came on screen has no track until it is subscribed.
  if (!note && isTrackReference(trackRef) && trackRef.publication.track)
    return (
      <VideoTrack
        key={trackRef.publication.trackSid}
        trackRef={trackRef}
        style={StyleSheet.absoluteFill}
        zOrder={layered ? 1 : undefined}
        objectFit={person.source === "screen_share" ? "contain" : "cover"}
        mirror={person.local && person.source === "camera" && facing === "user"}
      />
    );
  return (
    <Box style={styles.noVideo}>
      <Box style={styles.initials} accessible={false}>
        <Text style={styles.initialsText}>{initials(person.name)}</Text>
      </Box>
      {!!note && <Text style={styles.note}>{note}</Text>}
    </Box>
  );
}

/** The caption over a tile: name, state, meeting badges and actions, pin. */
export function NativeTileCaption({
  person,
  quality,
  pinned,
  badge,
  actions,
  onPin,
}: {
  person: StagePerson;
  quality?: CallConnectionQuality;
  pinned: boolean;
  badge?: ReactNode;
  actions?: ReactNode;
  onPin: () => void;
}) {
  const indicator = person.source === "camera" && !person.local ? qualityIndicator(quality) : undefined;
  return (
    <Box style={styles.caption}>
      <Box style={styles.captionText}>
        <Text numberOfLines={1} style={styles.name}>
          {person.label}
        </Text>
        {person.micOff && <Text style={styles.state}>Muted</Text>}
        {indicator?.weak && <Text style={styles.weak}>{indicator.label}</Text>}
        {badge}
      </Box>
      {actions}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pinned ? `Unpin ${person.label}` : `Pin ${person.label}`}
        accessibilityState={{ selected: pinned }}
        hitSlop={12}
        onPress={onPin}
        style={styles.pin}
      >
        <Text style={styles.name}>{pinned ? "Unpin" : "Pin"}</Text>
      </Pressable>
    </Box>
  );
}

const styles = {
  noVideo: { flex: 1, width: "100%", alignItems: "center", justifyContent: "center", gap: space.xs, backgroundColor: "#19251f" },
  initials: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: colors.accentSoft },
  initialsText: { color: colors.accent, fontSize: 18, fontWeight: "600" },
  note: { color: "#D7DFD9", fontSize: 12, textAlign: "center" },
  caption: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
    paddingHorizontal: space.xs,
    paddingVertical: 2,
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  captionText: { flex: 1, minWidth: 0 },
  name: { color: colors.onAccent, fontSize: 12 },
  state: { color: "#D7DFD9", fontSize: 11 },
  weak: { color: "#FFB4A6", fontSize: 11 },
  pin: { paddingHorizontal: space.sm, paddingVertical: space.xs, borderRadius: metrics.radius, backgroundColor: "rgba(0,0,0,0.45)" },
} as const;
