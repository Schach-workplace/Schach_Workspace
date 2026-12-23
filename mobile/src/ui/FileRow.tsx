import { Pressable, StyleSheet, Text, View } from "react-native";
import { formatFileSize } from "../../../shared/communication/channelFiles";
import { usePressOnce } from "./Button";
import { IconBox } from "./IconBox";
import { Meta } from "./Meta";
import { icons, type AppIcon } from "./icons";
import { border, color, radius, size, space, stroke, text } from "./theme";

export type FileRowState = "ready" | "waiting" | "uploading" | "checking" | "failed" | "unavailable";

export type FileRowProps = {
  name: string;
  type: string; // "application/pdf" from the server, or a short word: "PDF"
  size?: number | string; // bytes, or ready words: "4.2 MB"
  state?: FileRowState;
  onPress?: () => void; // opens the file
  onRemove?: () => void;
  spokenLabel?: string;
  testID?: string;
};

const STATE: Record<Exclude<FileRowState, "ready">, { icon: AppIcon; words: string; problem?: boolean }> = {
  waiting: { icon: icons.offline, words: "Waiting for internet" },
  uploading: { icon: icons.upload, words: "Uploading" },
  checking: { icon: icons.security, words: "Checking the file" },
  failed: { icon: icons.failed, words: "Not uploaded", problem: true },
  unavailable: { icon: icons.notAllowed, words: "Cannot be opened", problem: true },
};

const TABLES = ["XLSX", "XLS", "CSV", "ODS"];
const PICTURES = ["JPG", "JPEG", "PNG", "HEIC", "HEIF", "WEBP", "GIF"];
const SHORT: Record<string, string> = { JPEG: "JPG", PLAIN: "TXT" };

// The short word that people know from the end of a file name: PDF, XLSX, JPG
function kindOf(type: string, name: string): { word: string; icon: AppIcon } {
  const [group = "", detail] = type.toLowerCase().split("/");
  const ending = /\.([a-z0-9]{2,5})$/i.exec(name)?.[1];
  const simple = detail && /^[a-z0-9]{2,5}$/.test(detail) ? detail : null;
  // A word without "/" is already meant for people. A long server type without an ending says nothing to them
  const short = (detail === undefined ? type : (ending ?? simple ?? "")).toUpperCase();
  const word = detail === undefined ? type : (SHORT[short] ?? short) || "File";
  if (group === "image" || PICTURES.includes(short)) return { word, icon: icons.picture };
  if (group === "video") return { word, icon: icons.play };
  if (group === "audio") return { word, icon: icons.speaking };
  return { word, icon: TABLES.includes(short) ? icons.sheetFile : icons.document };
}

const nothing = () => undefined;

export function FileRow({
  name,
  type,
  size: bytes,
  state = "ready",
  onPress,
  onRemove,
  spokenLabel,
  testID,
}: FileRowProps) {
  const open = usePressOnce(onPress ?? nothing);
  const remove = usePressOnce(onRemove ?? nothing);
  const kind = kindOf(type, name);
  const facts = [kind.word, typeof bytes === "number" ? formatFileSize(bytes) : bytes].filter(Boolean).join(", ");
  const now = state === "ready" ? null : STATE[state];
  const spoken = spokenLabel ?? [name, facts, now?.words].filter(Boolean).join(", ");

  const inside = (
    <>
      <IconBox icon={kind.icon} box={size.fileBox} />
      <View style={styles.words}>
        <Text style={styles.name}>{name}</Text>
        <View style={styles.second}>
          {facts ? <Text style={styles.facts}>{facts}</Text> : null}
          {now ? (
            <Meta icon={now.icon} late={now.problem}>
              {now.words}
            </Meta>
          ) : null}
        </View>
      </View>
      {onPress && !onRemove ? (
        <View aria-hidden>
          <icons.open size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
        </View>
      ) : null}
    </>
  );

  return (
    <View style={styles.row}>
      {onPress ? (
        <Pressable
          onPress={open}
          accessibilityRole="button"
          accessibilityLabel={spoken}
          testID={testID}
          style={({ pressed }) => [styles.main, pressed && styles.pressed]}
        >
          {inside}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={spoken} testID={testID} style={styles.main}>
          {inside}
        </View>
      )}
      {onRemove ? (
        <Pressable
          onPress={remove}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${name}`}
          style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
        >
          <icons.close size={size.fieldIcon} color={color.ink} strokeWidth={stroke.icon} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  main: {
    flex: 1,
    minWidth: 0,
    minHeight: size.row + space.xxs, // 74 in the design
    paddingVertical: space.near,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  pressed: { backgroundColor: color.soft },
  words: { flex: 1, minWidth: 0 },
  name: { ...text.rowTitle, color: color.ink },
  second: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.wide, rowGap: space.xxs },
  facts: { ...text.meta, color: color.sub },
  remove: {
    minWidth: size.touch,
    minHeight: size.touch,
    marginRight: space.snug,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
});
