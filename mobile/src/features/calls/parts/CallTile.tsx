// M8-T05.2: a VideoTile with the live picture of LiveKit. Without a picture it shows the initials, never black.
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { VideoTrack, isTrackReference, type TrackReferenceOrPlaceholder } from "@livekit/react-native";
import type { StagePerson } from "../../../../../shared/communication/callLayout";
import type { CallPerson } from "../../../ui/CallerCard";
import { VideoTile, type VideoTileSize } from "../../../ui/VideoTile";

export type CallTileProps = {
  /** From useNativeStage: people.get(key) and refs.get(key). */
  person: StagePerson;
  trackRef?: TrackReferenceOrPlaceholder;
  /** video.show.has(key): the picture is on the screen and received. */
  shown: boolean;
  /** Name and photo of the app. Left out: the name the call knows. */
  face?: CallPerson;
  facing?: "user" | "environment";
  speaking?: boolean;
  pinned?: boolean;
  weakNetwork?: boolean;
  tileSize?: VideoTileSize;
  /** Drawn over another picture. */
  above?: boolean;
  onPress?: () => void;
  spokenAction?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export function CallTile({ person, trackRef, shown, face, facing = "user", above = false, ...tile }: CallTileProps) {
  // A picture that has just come on the screen has no track until it is received
  const live = shown && person.hasVideo && trackRef && isTrackReference(trackRef) && trackRef.publication.track ? trackRef : null;
  const screen = person.source === "screen_share";
  return (
    <VideoTile
      {...tile}
      person={face ?? { id: person.identity, name: person.name }}
      you={person.local}
      muted={person.micOff}
      video={
        live ? (
          <VideoTrack
            key={live.publication.trackSid}
            trackRef={live}
            style={StyleSheet.absoluteFill}
            zOrder={above ? 1 : undefined}
            objectFit={screen ? "contain" : "cover"}
            mirror={person.local && !screen && facing === "user"}
          />
        ) : undefined
      }
    />
  );
}
