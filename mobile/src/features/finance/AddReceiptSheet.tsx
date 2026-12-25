// No drawing: follows the receipt card of NewExpense and the file sheet of a task
import { StyleSheet, View } from "react-native";
import type { CaptureScope } from "../../capture";
import { Button } from "../../ui/Button";
import { FileRow } from "../../ui/FileRow";
import { icons } from "../../ui/icons";
import { MenuRow } from "../../ui/MenuRow";
import { PhotoTile } from "../../ui/PhotoTile";
import { Sheet } from "../../ui/Sheet";
import { size, space } from "../../ui/theme";
import { UploadProgress } from "../../ui/UploadProgress";
import { useAddReceipt } from "./useAddReceipt";

export type AddReceiptSheetProps = {
  open: boolean;
  scope: CaptureScope; // where the receipt goes
  receipts: readonly { id: string }[];
  onAdded: () => Promise<void>;
  onClose: () => void;
};

export function AddReceiptSheet({ open, scope, receipts, onAdded, onClose }: AddReceiptSheetProps) {
  const receipt = useAddReceipt(scope, { receipts, allowed: open, onAdded });
  const { file, phase } = receipt;
  const isPhoto = !!file?.mime.startsWith("image/");
  const discard = () => receipt.discard();
  return (
    <Sheet
      open={open}
      title={phase === "preview" ? (isPhoto ? "Add this photo?" : "Add this file?") : "Add a receipt"}
      onClose={() => {
        // A file that was not sent stays, so that the person can try again
        if (phase === "preview") discard();
        onClose();
      }}
      actions={
        phase === "preview" ? (
          <>
            <Button label="Discard" icon={icons.close} onPress={discard} />
            <Button
              kind="primary"
              label="Add receipt"
              icon={icons.check}
              testID="expense-receipt-send"
              onPress={() => void receipt.send()}
            />
          </>
        ) : undefined
      }
    >
      {!file ? (
        <>
          <MenuRow
            icon={icons.photo}
            label="Take photo"
            detail="The whole receipt must be in the picture"
            testID="expense-receipt-camera"
            onPress={() => void receipt.add("camera")}
          />
          <MenuRow
            icon={icons.upload}
            label="Choose file"
            detail="A photo or a PDF, up to 10 MB"
            testID="expense-receipt-file"
            onPress={() => void receipt.add("file")}
          />
        </>
      ) : phase === "preview" ? (
        <View style={styles.preview}>
          {isPhoto ? (
            <PhotoTile source={{ uri: file.uri }} spokenLabel="The photo you took or chose" box={PREVIEW} />
          ) : null}
          <FileRow name={file.name} type={file.mime} size={file.size} />
        </View>
      ) : (
        <UploadProgress
          name={file.name}
          state={phase === "sending" ? "uploading" : "failed"}
          error={`Not sent. ${receipt.failure}`}
          onRetry={() => void receipt.send()}
          onCancel={phase === "sending" ? undefined : discard}
          testID="expense-receipt-upload"
        />
      )}
    </Sheet>
  );
}

const PREVIEW = size.stateCircle * 2; // large enough to see if the photo is sharp

const styles = StyleSheet.create({
  preview: { alignItems: "center", gap: space.md, paddingBottom: space.lg },
});
