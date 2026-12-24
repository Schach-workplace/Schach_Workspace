import { StyleSheet, Text, View } from "react-native";
import type { UploadSnapshot } from "../../../../../shared/communication/resumableUpload";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { PhotoTile } from "../../../ui/PhotoTile";
import { color, space, text } from "../../../ui/theme";
import { clockWords } from "../logic/chatTime";
import { Bubble, SignLine } from "../parts/Bubble";
import { fileKind } from "../parts/FileBubble";
import { progressOf, type Parcel } from "./useAttachments";

export type ParcelBubbleProps = {
  parcel: Parcel;
  uploads: readonly UploadSnapshot[];
  onStop: () => void;
  onTryAgain: () => void;
  onThrowAway: () => void;
};

const TILE = 72;
const SHOWN = 3;

// A message with files on its way: how far it is, and what the person can do. The files stay until they are sent
export function ParcelBubble({ parcel, uploads, onStop, onTryAgain, onThrowAway }: ParcelBubbleProps) {
  const { files, caption, state, refusal } = parcel;
  const progress = progressOf(parcel, uploads);
  const pictures = files.filter(({ kind }) => kind === "image");
  const names = files.filter(({ kind }) => kind !== "image");
  const way =
    state === "sending"
      ? `${progress.words}${progress.percent === undefined ? "" : `, ${progress.percent}%`}`
      : state === "stopped"
        ? "Upload stopped"
        : [refusal?.title ?? "Not sent", refusal?.detail].filter(Boolean).join(". ");
  const what = pictures.length > 1 ? `${pictures.length} photos` : pictures.length ? "Photo" : "";
  return (
    <Bubble
      own
      name="You"
      time={clockWords(parcel.at)}
      state={state === "sending" ? "sending" : "notSent"}
      words={[what, ...names.map(({ name }) => name), caption, way].filter(Boolean).join(", ")}
      testID="chat-parcel"
      after={
        <View style={styles.buttons}>
          {state === "sending" ? (
            progress.canStop ? <Button label="Cancel" icon={icons.close} spokenLabel="Cancel the upload" onPress={onStop} /> : null
          ) : (
            <>
              <Button label="Throw away" icon={icons.remove} onPress={onThrowAway} />
              <Button kind="primary" label="Try again" icon={icons.retry} onPress={onTryAgain} />
            </>
          )}
        </View>
      }
    >
      {pictures.length ? (
        <View style={styles.pictures}>
          {pictures.slice(0, SHOWN).map((file, index) => (
            <PhotoTile key={file.uri} source={{ uri: file.uri }} spokenLabel={`Photo ${index + 1}`} box={TILE} />
          ))}
          {pictures.length > SHOWN ? <Text style={styles.more}>+{pictures.length - SHOWN}</Text> : null}
        </View>
      ) : null}
      {names.map((file) => (
        <SignLine key={file.uri} icon={fileKind(file.name, file.mime).icon} own>
          {file.name}
        </SignLine>
      ))}
      {caption ? (
        <Text numberOfLines={2} style={styles.caption}>
          {caption}
        </Text>
      ) : null}
      <View accessibilityLiveRegion={state === "failed" ? "assertive" : "none"}>
        <SignLine icon={state === "sending" ? icons.upload : icons.missing} own>
          {way}
        </SignLine>
      </View>
    </Bubble>
  );
}

const styles = StyleSheet.create({
  pictures: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingBottom: space.xs },
  more: { ...text.rowTitle, color: color.onBar, paddingHorizontal: space.xs },
  caption: { ...text.message, color: color.onBar },
  buttons: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: space.sm, paddingTop: space.sm },
});
