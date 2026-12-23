// M4-T06.2: the files of a task with their upload. The task page says "Files", the review page says "Proof".
import { useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { formatFileSize } from "../../../../shared/communication/channelFiles";
import { Button } from "../../ui/Button";
import { FileRow } from "../../ui/FileRow";
import { icons } from "../../ui/icons";
import { PermissionCard } from "../../ui/PermissionCard";
import { PhotoTile } from "../../ui/PhotoTile";
import { SectionTitle } from "../../ui/SectionTitle";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { border, color, size, space } from "../../ui/theme";
import { UploadProgress } from "../../ui/UploadProgress";
import { instantDay } from "./taskDetailWords";
import type { TaskFile } from "./types";
import type { TaskFilesControl } from "./useTaskFiles";

/** After three files a row "Show all" (G-TASK-C11). */
const SHOWN = 3;

export type TaskFilesProps = {
  title: string; // "Files", "Proof"
  files: readonly TaskFile[];
  nameOf: (personId: string) => string | undefined;
  zone: string;
  now: Date;
  showAll?: boolean; // the reviewer must see every file
  upload?: TaskFilesControl; // only where this person may add files
  onOpen: (file: TaskFile) => void;
};

export function TaskFiles({ title, files, nameOf, zone, now, showAll = false, upload, onOpen }: TaskFilesProps) {
  const [all, setAll] = useState(showAll);
  const running = upload?.phase === "sending" || upload?.phase === "notSent";
  const shown = all ? files : files.slice(0, SHOWN);
  const { file: chosen } = upload ?? {};
  return (
    <>
      {files.length || running ? (
        <>
          <SectionTitle title={title} />
          <View style={styles.list}>
            {upload && running && chosen ? (
              <UploadProgress
                name={chosen.name}
                state={upload.phase === "sending" ? "uploading" : "failed"}
                error={`Not sent. ${upload.failure}`}
                onRetry={() => void upload.send()}
                onCancel={upload.phase === "sending" ? undefined : upload.discard}
                testID="task-upload"
              />
            ) : null}
            {shown.map((file) => {
              const about = [
                file.size === undefined ? "" : formatFileSize(file.size),
                file.uploadedBy && nameOf(file.uploadedBy),
                file.createdAt && instantDay(file.createdAt, zone, now),
              ]
                .filter(Boolean)
                .join(", ");
              return (
                <FileRow
                  key={file.id}
                  name={file.fileName}
                  type={file.mimeType ?? "application/octet-stream"}
                  size={about || undefined}
                  testID="task-file"
                  onPress={() => onOpen(file)}
                />
              );
            })}
          </View>
          {files.length > shown.length ? (
            <View style={styles.more}>
              <TextButton
                label="Show all"
                spokenLabel={`Show all ${files.length} files`}
                onPress={() => setAll(true)}
              />
            </View>
          ) : null}
        </>
      ) : null}

      {upload ? (
        <>
          <Sheet
            open={upload.phase === "preview" && !!chosen}
            title={chosen?.mime.startsWith("image/") ? "Send this photo?" : "Send this file?"}
            onClose={upload.discard}
            actions={
              <>
                <Button label="Discard" icon={icons.close} onPress={upload.discard} />
                <Button
                  kind="primary"
                  label="Send"
                  icon={icons.send}
                  testID="task-file-send"
                  onPress={() => void upload.send()}
                />
              </>
            }
          >
            {chosen ? (
              <View style={styles.preview}>
                {chosen.mime.startsWith("image/") ? (
                  <PhotoTile source={{ uri: chosen.uri }} spokenLabel="The photo you took or chose" box={PREVIEW} />
                ) : null}
                <FileRow name={chosen.name} type={chosen.mime} size={chosen.size} />
              </View>
            ) : null}
          </Sheet>
          <Sheet open={upload.cameraOff} title="Add photo" onClose={upload.closeCameraOff}>
            <View style={styles.permission}>
              <PermissionCard
                icon={icons.photo}
                title="The camera is off for this app"
                detail="Turn it on in Settings to take photos. You can also use Add file."
                onOpenSettings={() => {
                  upload.closeCameraOff();
                  void Linking.openSettings();
                }}
              />
            </View>
          </Sheet>
        </>
      ) : null}
    </>
  );
}

const PREVIEW = size.stateCircle * 2; // large enough to see if the photo is sharp

const styles = StyleSheet.create({
  list: { borderTopWidth: border.line, borderTopColor: color.line },
  more: { alignItems: "flex-start", paddingHorizontal: space.lg },
  preview: { alignItems: "center", gap: space.md, paddingBottom: space.lg },
  permission: { paddingHorizontal: space.lg, paddingBottom: space.xl },
});
