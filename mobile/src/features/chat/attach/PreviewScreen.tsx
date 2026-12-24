import { Image } from "expo-image";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RICH_TEXT_LIMITS } from "../../../../../shared/communication/richText";
import { useKeyboardOpen } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { FileRow } from "../../../ui/FileRow";
import { icons } from "../../../ui/icons";
import { PhotoTile } from "../../../ui/PhotoTile";
import { Screen } from "../../../ui/Screen";
import { color, radius, size, space, text } from "../../../ui/theme";
import { VideoPlayer } from "../../../ui/VideoPlayer";
import { BarButton } from "../composer/BarButton";
import { useBackKey } from "../viewer/useBackKey";
import type { Attachment } from "./chooseFiles";

export type PreviewScreenProps = {
  files: readonly Attachment[];
  caption: string;
  onCaption: (words: string) => void;
  onEarlier: (id: string) => void; // one place earlier in the message
  onRemove: (id: string) => void;
  onRemoveAll: () => void;
  onSend: () => void;
  onBack: () => void; // the files wait
};

const isSeen = ({ kind }: Attachment) => kind === "image" || kind === "video";

// The chosen files before they go: look, order, take away, write a caption. A document keeps its name instead
export function PreviewScreen({
  files,
  caption,
  onCaption,
  onEarlier,
  onRemove,
  onRemoveAll,
  onSend,
  onBack,
}: PreviewScreenProps) {
  useBackKey(onBack);
  const { bottom } = useSafeAreaInsets();
  const keyboardOpen = useKeyboardOpen();
  const [wanted, setWanted] = useState("");
  const [asking, setAsking] = useState(false);

  const seen = files.filter(isSeen);
  const others = files.filter((file) => !isSeen(file));
  const shown = seen.find(({ id }) => id === wanted) ?? seen.at(0);
  const photosOnly = files.every(({ kind }) => kind === "image");
  const several = `${files.length} ${photosOnly ? "photos" : "files"}`;
  const hasCaption = files.some(({ kind }) => kind !== "file");
  const nameOf = (file: Attachment) => `${file.kind === "video" ? "Video" : "Photo"} ${seen.indexOf(file) + 1}`;

  return (
    <>
      <Screen
        testID="chat-preview"
        title={files.length === 1 ? files[0].name : `${several} chosen`}
        topBar={{
          onBack,
          backLabel: "Go back",
          actions: [{ icon: icons.remove, label: "Throw away", onPress: () => setAsking(true) }],
        }}
        scroll={false}
        contentStyle={shown ? styles.stage : undefined}
        strip={
          <View style={[styles.strip, { paddingBottom: keyboardOpen ? space.near : Math.max(bottom, space.block) }]}>
            {hasCaption ? (
              <TextInput
                value={caption}
                onChangeText={onCaption}
                placeholder="Add a caption"
                placeholderTextColor={color.sub}
                accessibilityLabel="Add a caption"
                multiline
                maxLength={RICH_TEXT_LIMITS.maxCharacters}
                testID="preview-caption"
                style={styles.caption}
              />
            ) : (
              <Text style={styles.words}>{files.length === 1 ? "1 file" : several}</Text>
            )}
            <BarButton
              place="main"
              icon={icons.send}
              label={files.length > 1 ? `Send ${several}` : photosOnly ? "Send photo" : "Send file"}
              onPress={onSend}
              testID="preview-send"
            />
          </View>
        }
      >
        {shown ? (
          <View style={styles.large}>
            {shown.kind === "video" ? (
              <VideoPlayer key={shown.id} uri={shown.uri} name={shown.name} />
            ) : (
              <Image
                source={{ uri: shown.uri }}
                contentFit="contain"
                accessibilityLabel={nameOf(shown)}
                style={styles.photo}
              />
            )}
          </View>
        ) : null}
        {shown && seen.length > 1 ? (
          <View style={styles.order}>
            <ScrollView horizontal contentContainerStyle={styles.tiles} keyboardShouldPersistTaps="handled">
              {seen.map((file, index) => (
                <PhotoTile
                  key={file.id}
                  source={{ uri: file.uri }}
                  spokenLabel={nameOf(file)}
                  chosen={file === shown ? index + 1 : 0}
                  box={TILE}
                  onPress={() => setWanted(file.id)}
                  onRemove={() => onRemove(file.id)}
                />
              ))}
            </ScrollView>
            {seen.indexOf(shown) > 0 ? (
              <Button
                kind="onDark"
                icon={icons.back}
                label="Move earlier"
                spokenLabel={`Move ${nameOf(shown)} earlier`}
                onPress={() => {
                  setWanted(shown.id);
                  onEarlier(shown.id);
                }}
                style={styles.earlier}
              />
            ) : null}
          </View>
        ) : null}
        {others.length ? (
          <ScrollView style={shown ? styles.othersBelow : styles.others}>
            {others.map((file) => (
              <FileRow
                key={file.id}
                name={file.name}
                type={file.mime}
                size={file.size}
                onRemove={() => onRemove(file.id)}
              />
            ))}
          </ScrollView>
        ) : null}
      </Screen>
      <ConfirmSheet
        open={asking}
        danger
        title={files.length === 1 ? "Throw this file away?" : `Throw ${several} away?`}
        detail="Nothing was sent yet. What is on your phone stays there."
        confirmLabel="Throw away"
        confirmIcon={icons.remove}
        onConfirm={() => {
          setAsking(false);
          onRemoveAll();
        }}
        onClose={() => setAsking(false)}
      />
    </>
  );
}

const TILE = 72;

const styles = StyleSheet.create({
  stage: { backgroundColor: color.photoStage },
  large: { flex: 1, justifyContent: "center" },
  photo: { flex: 1, width: "100%" },
  order: { paddingVertical: space.near, gap: space.near },
  tiles: { paddingHorizontal: space.md, gap: space.sm },
  earlier: { alignSelf: "flex-start", marginLeft: space.md },
  others: { flex: 1 },
  othersBelow: { flexGrow: 0, maxHeight: "35%", backgroundColor: color.page },
  strip: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: space.sm,
    paddingTop: space.near,
    paddingHorizontal: space.near,
    backgroundColor: color.bar,
  },
  caption: {
    ...text.body,
    flex: 1,
    minWidth: 0,
    minHeight: size.composer,
    maxHeight: 140,
    paddingVertical: space.wide,
    paddingHorizontal: space.fields,
    borderRadius: radius.composer,
    backgroundColor: color.card,
    color: color.ink,
    textAlignVertical: "center",
  },
  words: { ...text.label, flex: 1, alignSelf: "center", paddingHorizontal: space.sm, color: color.onBar },
});
