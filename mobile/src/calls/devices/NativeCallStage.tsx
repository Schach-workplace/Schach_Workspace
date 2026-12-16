import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, useWindowDimensions } from "react-native";
import { Box, Pressable, Text } from "../../GluestackUI";
import {
  VideoTrack,
  isTrackReference,
  useRemoteParticipants,
  useRoomContext,
  useTracks,
} from "@livekit/react-native";
import { Track } from "livekit-client";
import {
  callLayout,
  galleryColumns,
  phoneGallerySize,
  pinLostNotice,
  tileKey,
  type LayoutMode,
  type LayoutTile,
} from "../../../../shared/communication/callLayout";
import { colors, metrics, space } from "../../mobileTheme";

type Facing = "user" | "environment";
type Ref = Extract<ReturnType<typeof useTracks>[number], { publication: object }>;

const SCREEN = Track.Source.ScreenShare as string;

function name(ref: Ref) {
  const participant = ref.participant as { isLocal?: boolean; name?: string; identity?: string };
  const who = participant.isLocal ? "You" : participant.name || participant.identity || "Participant";
  if (ref.source !== SCREEN) return who;
  return who === "You" ? "Your screen" : `${who}'s screen`;
}

/**
 * T032.03 on phones: speaker view (one stage, a strip of previews above it)
 * and gallery view, a pin per tile, and a remote shared screen on the stage
 * (fitted, so text stays readable). When a share stops, the layout falls
 * back on the next render and a pin on it is dropped with a notice. The
 * gallery adapts to the orientation (T032.04 rotation).
 */
export function NativeCallStage({ facing }: { facing: Facing }) {
  const room = useRoomContext() as unknown as {
    on?: (event: string, fn: (...args: any[]) => void) => void;
    off?: (event: string, fn: (...args: any[]) => void) => void;
  };
  const remoteParticipants = useRemoteParticipants();
  const { width, height } = useWindowDimensions();
  const tracks = useTracks([Track.Source.Camera, Track.Source.ScreenShare])
    .filter(isTrackReference)
    .filter((track) => !track.publication.isMuted && !!track.publication.track);
  const [mode, setMode] = useState<LayoutMode>("speaker");
  const [pinned, setPinned] = useState<string | undefined>();
  const [speakers, setSpeakers] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const previous = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!room?.on) return;
    const changed = (list: { identity?: string }[] | undefined) =>
      setSpeakers((list ?? []).map((p) => p.identity ?? "").filter(Boolean));
    room.on("activeSpeakersChanged", changed);
    return () => room.off?.("activeSpeakersChanged", changed);
  }, [room]);

  const refs = useMemo(() => {
    const map = new Map<string, Ref>();
    for (const ref of tracks) {
      const identity = (ref.participant as { identity?: string }).identity ?? ref.publication.trackSid;
      map.set(tileKey(identity, ref.source === SCREEN ? "screen_share" : "camera"), ref);
    }
    return map;
  }, [tracks]);
  const tiles: LayoutTile[] = [...refs.entries()].map(([key, ref]) => ({
    key,
    participant: key.slice(0, key.lastIndexOf(":")),
    local: !!ref.participant.isLocal,
    source: ref.source === SCREEN ? "screen_share" : "camera",
    hasVideo: true,
  }));
  const layout = callLayout({
    tiles,
    mode,
    pinned,
    speakers,
    previousStage: previous.current,
    maxGallery: phoneGallerySize(width, height),
  });
  useEffect(() => {
    previous.current = layout.stage;
  }, [layout.stage]);
  useEffect(() => {
    if (!layout.pinLost) return;
    setPinned(undefined);
    setNotice(pinLostNotice(true));
  }, [layout.pinLost]);

  // One's own camera is a preview, never the stage, unless pinned.
  const stageRef = layout.stage ? refs.get(layout.stage) : undefined;
  const stage = stageRef && (!stageRef.participant.isLocal || layout.pinned === layout.stage) ? stageRef : undefined;
  const strip = [...refs.entries()].filter(([, ref]) => ref !== stage);

  const video = (ref: Ref, style: object, preview: boolean) => (
    <VideoTrack
      key={ref.publication.trackSid}
      trackRef={ref}
      style={style}
      zOrder={preview ? 1 : undefined}
      objectFit={ref.source === SCREEN ? "contain" : "cover"}
      mirror={ref.participant.isLocal && ref.source !== SCREEN && facing === "user"}
    />
  );
  const pin = (key: string, ref: Ref) => {
    const isPinned = layout.pinned === key;
    const label = isPinned ? `Unpin ${name(ref)}` : `Pin ${name(ref)}`;
    return (
      <Pressable
        key={`pin-${key}`}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: isPinned }}
        onPress={() => {
          setNotice("");
          setPinned(isPinned ? undefined : key);
        }}
        style={styles.pin}
      >
        <Text style={styles.pinText}>{isPinned ? "Unpin" : "Pin"}</Text>
      </Pressable>
    );
  };

  const columns = galleryColumns(layout.gallery.length, width, height);
  return (
    <Box accessibilityLabel="Call video feeds" style={styles.stage}>
      {layout.mode === "gallery" ? (
        <Box style={styles.gallery}>
          {layout.gallery.map((key) => {
            const ref = refs.get(key)!;
            return (
              <Box key={key} style={[styles.galleryTile, { width: `${100 / columns}%` }]}>
                {video(ref, StyleSheet.absoluteFill, false)}
                {pin(key, ref)}
              </Box>
            );
          })}
          {layout.overflow > 0 && <Text style={styles.meta}>{layout.overflow} more in the call</Text>}
        </Box>
      ) : stage ? (
        <>
          {video(stage, StyleSheet.absoluteFill, false)}
          {pin(layout.stage!, stage)}
        </>
      ) : (
        <Text style={styles.meta} accessibilityLiveRegion="polite">
          {remoteParticipants.length ? "Their camera is off" : "Waiting for someone to join"}
        </Text>
      )}
      {layout.mode === "speaker" && strip.length > 0 && (
        <Box style={styles.previewTray}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.previews}>
            {strip.map(([key, ref]) => (
              <Box key={key}>
                {video(ref, styles.secondaryVideo, true)}
                {pin(key, ref)}
              </Box>
            ))}
          </ScrollView>
        </Box>
      )}
      <Box style={styles.modes} accessibilityLabel="Layout">
        {(["speaker", "gallery"] as const).map((value) => (
          <Pressable
            key={value}
            accessibilityRole="button"
            accessibilityLabel={value === "speaker" ? "Speaker view" : "Gallery view"}
            accessibilityState={{ selected: mode === value }}
            onPress={() => setMode(value)}
            style={[styles.pin, mode === value && styles.modeOn]}
          >
            <Text style={styles.pinText}>{value === "speaker" ? "Speaker" : "Gallery"}</Text>
          </Pressable>
        ))}
      </Box>
      {!!notice && (
        <Text style={styles.notice} accessibilityLiveRegion="polite">
          {notice}
        </Text>
      )}
    </Box>
  );
}

const styles = {
  stage: { flex: 1, backgroundColor: "#111914", alignItems: "center", justifyContent: "center" },
  meta: { color: "#D7DFD9", textAlign: "center" },
  notice: { position: "absolute", top: space.sm, left: space.md, right: space.md, color: "#D7DFD9", textAlign: "center" },
  previewTray: { position: "absolute", bottom: space.md, right: space.md, left: space.md },
  previews: { flexGrow: 1, justifyContent: "flex-end", gap: space.sm },
  secondaryVideo: { width: 100, aspectRatio: 3 / 4, backgroundColor: colors.text, borderRadius: metrics.radius },
  gallery: { flex: 1, width: "100%", flexDirection: "row", flexWrap: "wrap", alignContent: "center" },
  galleryTile: { aspectRatio: 3 / 4, padding: 2 },
  modes: { position: "absolute", top: space.sm, right: space.sm, flexDirection: "row", gap: space.xs },
  pin: { paddingHorizontal: space.sm, paddingVertical: 4, borderRadius: metrics.radius, backgroundColor: "rgba(0,0,0,0.45)", alignSelf: "flex-start" },
  modeOn: { backgroundColor: colors.accent },
  pinText: { color: colors.onAccent, fontSize: 12 },
} as const;
