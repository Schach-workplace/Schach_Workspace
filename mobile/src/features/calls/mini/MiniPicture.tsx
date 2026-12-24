// M8-T10.2: who is on the stage of a video call: the chosen person, the shared screen or who speaks.
import { StyleSheet, View } from "react-native";
import { useNativeStage } from "../../../calls/stage/useNativeStage";
import { useCallRoom } from "../engine/callRoomContext";
import { CallTile } from "../parts/CallTile";

export function MiniPicture() {
  const { window: place, media, facing } = useCallRoom();
  const { layout, people, refs, video } = useNativeStage({
    view: place.view,
    dispatch: place.dispatch,
    memory: place.memory,
    media,
    prioritizeShare: true,
    stageOnly: true,
  });
  const key = layout.stage;
  const person = key ? people.get(key) : undefined;
  if (!key || !person) return null;
  return (
    <View style={styles.picture}>
      <CallTile person={person} trackRef={refs.get(key)} shown={video.show.has(key)} facing={facing} tileSize="small" above style={styles.fill} />
    </View>
  );
}

const styles = StyleSheet.create({
  picture: { width: "100%", aspectRatio: 4 / 3 },
  fill: { flex: 1 },
});
