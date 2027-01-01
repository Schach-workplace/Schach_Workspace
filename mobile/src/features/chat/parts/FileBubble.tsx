import { StyleSheet, Text, View } from "react-native";
import { formatFileSize } from "../../../../../shared/communication/channelFiles";
import { deletedAttachmentText } from "../../../../../shared/communication/media";
import { icons, type AppIcon } from "../../../ui/icons";
import { color, size, space, stroke, text } from "../../../ui/theme";
import { Bubble, SignLine, type BubbleFrameProps } from "./Bubble";

// uploading: on its way. checking: the server scans it. refused: the check said no. gone: missing. deleted: by the person who sent it
export type FileState = "ready" | "uploading" | "checking" | "refused" | "gone" | "deleted";

export const FILE_STATE: Record<Exclude<FileState, "ready">, { icon: AppIcon; words: string }> = {
  uploading: { icon: icons.upload, words: "Uploading" },
  checking: { icon: icons.security, words: "Checking the file" },
  refused: { icon: icons.notAllowed, words: "This file was refused" },
  gone: { icon: icons.missing, words: "File is no longer available" },
  deleted: { icon: icons.remove, words: deletedAttachmentText },
};

export type FileBubbleProps = BubbleFrameProps & {
  fileName: string;
  type?: string; // "application/pdf". Without it the kind comes from the end of the name
  bytes?: number; // left out while the server does not send it
  file?: FileState;
  progress?: number; // 0 to 1, while it is uploading
  onOpen?: () => void;
};

const SHORT: Record<string, string> = { JPEG: "JPG", PLAIN: "TXT", MPEG: "MP3", QUICKTIME: "MOV" };
const SOUNDS = ["M4A", "MP3", "WAV", "OGG"];
const FILMS = ["MP4", "WEBM", "MOV"];
const PICTURES = ["JPG", "PNG", "WEBP", "HEIC", "GIF"];

// The short word that people know from the end of a file name: PDF, XLSX, JPG
export function fileKind(fileName: string, type = ""): { word: string; icon: AppIcon } {
  const ending = /\.(?!\d+$)([a-z0-9]{2,5})$/i.exec(fileName.trim())?.[1]; // not the 12 of "Report 3.12"
  const detail = /^[a-z]+\/([a-z0-9]{2,9})$/i.exec(type)?.[1];
  const found = (ending ?? detail ?? "").toUpperCase();
  const word = SHORT[found] ?? found;
  const icon = PICTURES.includes(word)
    ? icons.picture
    : FILMS.includes(word)
      ? icons.play
      : SOUNDS.includes(word)
        ? icons.speaking
        : icons.document;
  return { word: word || "File", icon };
}

// A tap opens the file, a long press opens the options
export function FileBubble({ fileName, type, bytes, file = "ready", progress, onOpen, ...bubble }: FileBubbleProps) {
  const kind = fileKind(fileName, type);
  const facts = [kind.word, bytes !== undefined && formatFileSize(bytes)].filter(Boolean).join(", ");
  const now = file === "ready" ? null : FILE_STATE[file];
  const percent =
    file === "uploading" && progress !== undefined && Number.isFinite(progress)
      ? Math.round(Math.min(1, Math.max(0, progress)) * 100)
      : null;
  const words = now && percent !== null ? `${now.words}, ${percent}%` : now?.words;
  const open = file === "ready" ? onOpen : undefined;
  const own = bubble.own ?? false;
  const ink = own ? color.onBar : color.ink;
  return (
    <Bubble
      {...bubble}
      words={[fileName, facts, words].filter(Boolean).join(", ")}
      onPress={open}
      hint={open ? "Opens the file" : undefined}
    >
      <View style={styles.file}>
        <kind.icon size={FILE_ICON} color={ink} strokeWidth={stroke.icon} />
        <View style={styles.words}>
          <Text style={[styles.name, { color: ink }]}>{fileName}</Text>
          <Text style={[styles.facts, { color: ink }]}>{facts}</Text>
          {now && words ? (
            <SignLine icon={now.icon} own={own}>
              {words}
            </SignLine>
          ) : null}
        </View>
      </View>
    </Bubble>
  );
}

const FILE_ICON = size.tickBox; // 30 in the design
// Not in the theme yet, see the report of M7-T04: size.fileBubble
const NARROWEST = 220;

const styles = StyleSheet.create({
  file: { flexDirection: "row", alignItems: "center", gap: space.near, minWidth: NARROWEST, paddingVertical: space.xs },
  words: { flexShrink: 1 },
  name: text.rowTitle,
  facts: text.meta,
});
