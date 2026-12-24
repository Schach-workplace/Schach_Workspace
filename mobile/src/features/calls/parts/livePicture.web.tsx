// In a browser there is no call: the place of the picture stays empty, with its real size. See livePicture.ts.
import { View, type StyleProp, type ViewStyle } from "react-native";
import type { TrackReference, TrackReferenceOrPlaceholder } from "@livekit/react-native";

export type { TrackReferenceOrPlaceholder };

export const isTrackReference = (ref?: TrackReferenceOrPlaceholder): ref is TrackReference => !!ref?.publication;

export function VideoTrack({ style }: { trackRef?: TrackReference; style?: StyleProp<ViewStyle> }) {
  return <View testID="live-picture" style={style} />;
}
