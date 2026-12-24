import { useState, type ReactNode } from "react";
import { Image, StyleSheet, Text, View, type ImageSourcePropType } from "react-native";
import { photoKey } from "../../../ui/Avatar";
import { icons, type AppIcon } from "../../../ui/icons";
import { color, radius, size, space, stroke, text } from "../../../ui/theme";
import { Bubble, type BubbleFrameProps } from "./Bubble";
import { FILE_STATE, type FileState } from "./FileBubble";

// loading: the phone gets the picture. failed: it could not get it
export type PhotoState = FileState | "loading" | "failed";

export type PhotoBubbleProps = BubbleFrameProps & {
  source?: ImageSourcePropType; // the preview, once the phone has it
  photo?: PhotoState;
  caption?: ReactNode; // MessageText under the photo
  captionWords?: string; // the same in one line, for the screen reader
  onOpen?: () => void;
  onRetry?: () => void; // after failed
};

const PHOTO_STATE: Record<Exclude<PhotoState, "ready">, { icon: AppIcon; words: string }> = {
  ...FILE_STATE,
  loading: { icon: icons.picture, words: "Loading the photo" },
  failed: { icon: icons.failed, words: "The photo could not be loaded" },
};

// A tap opens the photo, a long press opens the options
export function PhotoBubble({
  source,
  photo = "ready",
  caption,
  captionWords,
  onOpen,
  onRetry,
  ...bubble
}: PhotoBubbleProps) {
  const [broken, setBroken] = useState<string | null>(null);
  const key = source ? photoKey(source) : null;
  const own = bubble.own ?? false;
  const ink = own ? color.onBar : color.ink;
  const state: PhotoState = photo !== "ready" ? photo : !source ? "loading" : key === broken ? "failed" : "ready";
  const now = state === "ready" ? null : PHOTO_STATE[state];
  const again = state === "failed" && onRetry ? onRetry : undefined;
  const press = again
    ? () => {
        setBroken(null);
        again();
      }
    : state === "ready" || state === "loading" || state === "failed"
      ? onOpen // the large picture can still work
      : undefined;

  return (
    <Bubble
      {...bubble}
      words={["Photo", now?.words, captionWords].filter(Boolean).join(", ")}
      onPress={press}
      hint={again ? "Tries again" : press ? "Opens the photo" : undefined}
    >
      {now ? (
        <View style={[styles.photo, styles.empty, own && styles.emptyOwn]}>
          <now.icon size={size.icon} color={ink} strokeWidth={stroke.icon} />
          <Text style={[styles.words, { color: ink }]}>{again ? `${now.words}. Tap to try again.` : now.words}</Text>
        </View>
      ) : source ? (
        <Image source={source} resizeMode="cover" onError={() => setBroken(key)} style={[styles.photo, styles.picture]} />
      ) : null}
      {caption}
    </Bubble>
  );
}

// Not in the theme yet, see the report of M7-T04: size.chatPhotoWidth and size.chatPhotoHeight
const WIDTH = 240;
const HEIGHT = 150;

const styles = StyleSheet.create({
  photo: {
    width: WIDTH,
    marginTop: space.xxs,
    marginHorizontal: -space.xs,
    marginBottom: space.xs, // 5 in the design
    borderRadius: radius.field,
  },
  picture: { height: HEIGHT },
  // Words stand here, so it may grow
  empty: {
    minHeight: HEIGHT,
    padding: space.md,
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    backgroundColor: color.soft,
  },
  emptyOwn: { backgroundColor: color.barRaised },
  words: { ...text.meta, textAlign: "center" },
});
