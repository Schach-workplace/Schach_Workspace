// M5-T04.2: the first thing of the expense form. The photos are still on the phone, so the card says "added" and
// never "uploaded". Receipts of a saved expense stand here too; the Receipt page removes them.
import { Linking, StyleSheet, Text, View } from "react-native";
import { formatFileSize } from "../../../../shared/communication/channelFiles";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { Field } from "../../ui/Field";
import { FileRow } from "../../ui/FileRow";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { PermissionCard } from "../../ui/PermissionCard";
import { PhotoTile } from "../../ui/PhotoTile";
import { TextButton } from "../../ui/TextButton";
import { color, size, space, text } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import { ErrorLine } from "../tasks/TaskFormParts";
import type { ReceiptPhoto, ReceiptUpload } from "./useReceiptUpload";

export type ReceiptCardProps = {
  upload: Pick<ReceiptUpload, "photos" | "receipts" | "cameraOff" | "closeCameraOff">;
  error?: string;
  noReceipt: boolean; // the field for the reason is open
  reason: string;
  reasonError?: string;
  onAdd: (from: "camera" | "file") => void;
  onRemove: (id: string) => void;
  onNoReceipt: () => void;
  onReason: (reason: string) => void;
};

const isPhoto = ({ file }: ReceiptPhoto) => file.mime.startsWith("image/");
const count = (many: number, word: string) => (many ? `${many} ${word}${many === 1 ? "" : "s"}` : "");

function wordsOf(photos: readonly ReceiptPhoto[], saved: number): { title: string; detail: string } {
  if (!photos.length)
    return saved
      ? { title: "Receipt saved", detail: count(saved, "file") }
      : { title: "Add the receipt", detail: "Take a photo or choose a file." };
  const pictures = photos.filter(isPhoto).length;
  const bytes = photos.reduce((sum, { file }) => sum + file.size, 0);
  return {
    title: pictures ? "Receipt photo added" : "Receipt file added",
    detail: [count(pictures, "photo"), count(photos.length - pictures, "file"), formatFileSize(bytes)]
      .filter(Boolean)
      .join(", "),
  };
}

export function ReceiptCard({
  upload, error, noReceipt, reason, reasonError, onAdd, onRemove, onNoReceipt, onReason,
}: ReceiptCardProps) {
  const { large } = useTextSize();
  const { photos, receipts, cameraOff, closeCameraOff } = upload;
  const { title, detail } = wordsOf(photos, receipts.length);
  const has = photos.length + receipts.length > 0;
  const pictures = photos.filter(isPhoto);
  // Two buttons beside each other in the design. Large text needs the whole width for each
  const button = large ? styles.wide : styles.half;
  return (
    <View style={styles.all}>
      <Card strong testID="expense-receipt">
        <View accessible accessibilityLiveRegion="polite" accessibilityLabel={`${title}, ${detail}`} style={styles.head}>
          <IconBox icon={icons.expense} of={has ? "green" : "grey"} box={size.receiptBox} />
          <View style={styles.words}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.detail}>{detail}</Text>
          </View>
        </View>
        {pictures.length ? (
          <View style={styles.tiles}>
            {pictures.map(({ id, file }, index) => (
              <PhotoTile
                key={id}
                source={{ uri: file.uri }}
                spokenLabel={`Receipt, photo ${index + 1}`}
                box={TILE}
                onRemove={() => onRemove(id)}
              />
            ))}
          </View>
        ) : null}
        {photos.length + receipts.length > pictures.length ? (
          <View style={styles.files}>
            {photos
              .filter((one) => !isPhoto(one))
              .map(({ id, file }) => (
                <FileRow key={id} name={file.name} type={file.mime} size={file.size} onRemove={() => onRemove(id)} />
              ))}
            {receipts.map(({ id, fileName }) => (
              <FileRow key={id} name={fileName} type={ANY_FILE} />
            ))}
          </View>
        ) : null}
        {/* Together: the empty place for the error would add a gap of the card under the buttons */}
        <View>
          <View style={styles.buttons}>
            <Button
              label="Take photo"
              icon={icons.photo}
              style={button}
              testID="expense-take-photo"
              onPress={() => onAdd("camera")}
            />
            <Button
              label="Choose file"
              icon={icons.upload}
              style={button}
              testID="expense-choose-file"
              onPress={() => onAdd("file")}
            />
          </View>
          <ErrorLine error={error} />
        </View>
      </Card>
      {cameraOff ? (
        <PermissionCard
          icon={icons.photo}
          title="The camera is off for this app"
          detail="Turn it on in Settings to take photos. You can also choose a file."
          onOpenSettings={() => {
            closeCameraOff();
            void Linking.openSettings();
          }}
        />
      ) : null}
      {reason || (noReceipt && !has) ? (
        <Field
          label="Why is there no receipt?"
          multiline
          value={reason}
          onChangeText={onReason}
          help="At least 12 letters. The person who approves it reads this."
          error={reasonError}
          testID="expense-no-receipt-reason"
        />
      ) : has ? null : (
        <TextButton label="I have no receipt" style={styles.none} testID="expense-no-receipt" onPress={onNoReceipt} />
      )}
    </View>
  );
}

const TILE = 2 * size.touch; // the x is 44 and leaves the rest of the photo in view
const ANY_FILE = "application/octet-stream"; // then the row reads the kind from the name

const styles = StyleSheet.create({
  all: { gap: space.sm },
  head: { flexDirection: "row", alignItems: "center", gap: space.md },
  words: { flex: 1, minWidth: 0 },
  title: { ...text.rowTitleHeavy, color: color.ink },
  detail: { ...text.meta, color: color.sub },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  files: { marginHorizontal: -space.lg }, // a file row brings its own space at the sides
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: space.near },
  half: { flexGrow: 1, flexBasis: 0, alignSelf: "stretch" },
  wide: { flexGrow: 1, flexBasis: "100%" },
  none: { alignSelf: "flex-start" },
});
