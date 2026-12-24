import { useState } from "react";
import { Image } from "expo-image";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Button } from "./Button";
import { IconBox } from "./IconBox";
import { icons, type AppIcon } from "./icons";
import { Loading } from "./Loading";
import { border, color, size, space, text } from "./theme";

export type ViewFile = {
  name: string; // "receipt.jpg"
  mimeType?: string;
  size?: string; // in words: "1.2 MB"
  uri?: string; // a photo: where it is
  headers?: Record<string, string>;
  text?: string; // a text file: its words, already loaded by the page
};

export type FileViewProps = {
  file: ViewFile;
  onOpen?: () => void; // opens it in another app of the phone
  onShare?: () => void;
};

// Only what every phone can draw. HEIC, TIFF and SVG are not in the list on purpose
const PHOTO = /^image\/(jpe?g|png|webp|gif)$/i;
const TEXT = /^(text\/|application\/json\b)/i;

export type FileLook = "photo" | "text" | "other";

export function fileLook({ mimeType = "", uri, text: words }: ViewFile): FileLook {
  if (uri && PHOTO.test(mimeType)) return "photo";
  if (words !== undefined && TEXT.test(mimeType)) return "text";
  return "other";
}

const iconOf = (mimeType = ""): AppIcon =>
  mimeType.startsWith("image/")
    ? icons.picture
    : /sheet|excel|csv/i.test(mimeType)
      ? icons.sheetFile
      : icons.document;

// Shows a photo or a text file inside the app. For everything else it says honestly that it cannot.
export function FileView({ file, onOpen, onShare }: FileViewProps) {
  const [broken, setBroken] = useState<string | null>(null); // address of a photo that did not load
  const look = fileLook(file);
  if (look === "photo" && file.uri && broken !== file.uri)
    return <Photo key={file.uri} file={file} uri={file.uri} onFail={() => setBroken(file.uri ?? null)} />;
  if (look === "text")
    return (
      <ScrollView style={styles.fill} contentContainerStyle={styles.page}>
        <Text selectable style={styles.paper}>
          {file.text === "" ? "This file is empty." : file.text}
        </Text>
      </ScrollView>
    );
  const failed = look === "photo";
  return (
    <ScrollView style={styles.fill} contentContainerStyle={[styles.page, styles.other]}>
      <IconBox icon={iconOf(file.mimeType)} box={size.stateCircle} />
      <Text accessibilityRole="header" style={styles.name}>
        {file.name}
      </Text>
      {file.size ? <Text style={styles.detail}>{file.size}</Text> : null}
      <Text accessibilityLiveRegion="polite" style={styles.detail}>
        {failed ? "The photo did not load. Check your connection." : "The app cannot show this kind of file."}
        {onOpen ? " You can open it in another app." : ""}
      </Text>
      <View style={styles.actions}>
        {failed ? (
          <Button kind="dark" label="Try again" icon={icons.retry} onPress={() => setBroken(null)} />
        ) : null}
        {onOpen ? (
          <Button
            kind={failed ? "line" : "dark"}
            label="Open in another app"
            spokenLabel={`Open ${file.name} in another app`}
            onPress={onOpen}
          />
        ) : null}
        {onShare ? (
          <Button label="Share" icon={icons.share} spokenLabel={`Share ${file.name}`} onPress={onShare} />
        ) : null}
      </View>
    </ScrollView>
  );
}

function Photo({ file, uri, onFail }: { file: ViewFile; uri: string; onFail: () => void }) {
  const [ratio, setRatio] = useState<number | null>(null); // width to height, known after loading
  const [ready, setReady] = useState(false);
  return (
    <ScrollView
      style={styles.fill}
      contentContainerStyle={styles.page}
      maximumZoomScale={4} // iOS only: two fingers make it larger
    >
      <Image
        source={{ uri, headers: file.headers }}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Photo, ${file.name}`}
        contentFit="contain"
        cachePolicy="memory" // a photo of a record is never stored on the phone
        onLoad={(event) => {
          const { width, height } = event.source ?? {};
          if (width && height) setRatio(width / height);
          setReady(true);
        }}
        onError={onFail}
        style={[styles.photo, ratio === null ? styles.photoWaiting : { aspectRatio: ratio }]}
      />
      {ready ? null : (
        <View pointerEvents="none" style={styles.over}>
          <Loading label="Loading photo" />
        </View>
      )}
    </ScrollView>
  );
}

const PAPER_HEIGHT = 440; // the paper of a receipt before its real size is known

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.page },
  page: { flexGrow: 1, paddingVertical: space.xxl, paddingHorizontal: space.xxl },
  photo: { width: "100%", borderWidth: border.line, borderColor: color.line, backgroundColor: color.card },
  photoWaiting: { height: PAPER_HEIGHT },
  over: { ...StyleSheet.absoluteFill, justifyContent: "center" },
  paper: {
    ...text.longText,
    color: color.ink,
    minHeight: PAPER_HEIGHT,
    padding: space.block,
    borderWidth: border.line,
    borderColor: color.line,
    backgroundColor: color.card,
  },
  other: { alignItems: "center", justifyContent: "center", gap: space.near },
  name: { ...text.sheetTitle, color: color.ink, textAlign: "center", marginTop: space.md },
  detail: { ...text.longText, color: color.sub, textAlign: "center" },
  actions: { marginTop: space.md, flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: space.near },
});
