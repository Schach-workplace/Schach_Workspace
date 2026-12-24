// M7-T08: photos, the camera and files in a chat. The page has three places for them:
// AttachSlot above the message box, AttachPanelSlot under it, AttachPages over the whole conversation.
import { ScrollView, StyleSheet, View } from "react-native";
import { Notice } from "../../../ui/Notice";
import { space } from "../../../ui/theme";
import { AttachPanel } from "../attach/AttachPanel";
import { CameraScreen } from "../attach/CameraScreen";
import { ParcelBubble } from "../attach/ParcelBubble";
import { PreviewScreen } from "../attach/PreviewScreen";
import type { TileActions, TileId } from "../attach/tiles";
import { useAttachments, useSentAttachments, useUploads } from "../attach/useAttachments";
import { useBackKey } from "../viewer/useBackKey";

export type AttachSlotProps = {
  company: string;
  conversation: string;
  open: "attach" | "camera" | null; // the panel, or the camera directly
  onClose: () => void;
  onSent: () => Promise<void>; // the file is in the chat: read the messages again
};

/** Files on their way, and chosen files that wait. */
export function AttachSlot({ company, conversation, onSent }: AttachSlotProps) {
  const attach = useAttachments(company, conversation);
  const uploads = useUploads();
  useSentAttachments(company, conversation, onSent);
  const { chosen, page, parcels } = attach;
  return (
    <>
      {parcels.length ? (
        <ScrollView style={styles.parcels} contentContainerStyle={styles.parcelsInside}>
          {parcels.map((parcel) => (
            <ParcelBubble
              key={parcel.id}
              parcel={parcel}
              uploads={uploads}
              onStop={() => attach.stop(parcel.id)}
              onTryAgain={() => void attach.tryAgain(parcel.id)}
              onThrowAway={() => attach.throwAway(parcel.id)}
            />
          ))}
        </ScrollView>
      ) : null}
      {chosen.length && !page ? (
        <Notice
          text={chosen.length === 1 ? "1 file is ready to send." : `${chosen.length} files are ready to send.`}
          action={{ label: "Open", onPress: () => attach.openPage("preview") }}
        />
      ) : null}    </>
  );
}

export type AttachPanelSlotProps = Pick<AttachSlotProps, "company" | "conversation" | "open" | "onClose"> & {
  // Leave one out without the right, or when its page does not exist: then its tile is not there
  onVoice?: () => void;
  onSchedule?: () => void;
  onTask?: () => void;
  onMeeting?: () => void;
  onPoll?: () => void;
  onBold?: () => void;
};

/** The white panel under the message box. */
export function AttachPanelSlot({ open, ...panel }: AttachPanelSlotProps) {
  return open === "attach" ? <OpenPanel {...panel} /> : null;
}

function OpenPanel({
  company,
  conversation,
  onClose,
  onVoice,
  onSchedule,
  onTask,
  onMeeting,
  onPoll,
  onBold,
}: Omit<AttachPanelSlotProps, "open">) {
  const attach = useAttachments(company, conversation);
  useBackKey(onClose);
  const all: TileActions = {
    photos: () => void attach.choosePhotos(),
    camera: () => attach.openPage("camera"),
    file: () => void attach.chooseFiles(),
    voice: onVoice,
    schedule: onSchedule,
    task: onTask,
    meeting: onMeeting,
    poll: onPoll,
    bold: onBold,
  };
  const actions: TileActions = {};
  for (const id of Object.keys(all) as TileId[]) {
    const act = all[id];
    if (!act) continue;
    actions[id] = () => {
      onClose();
      act();
    };
  }
  return <AttachPanel actions={actions} />;
}

/** The camera and the preview, over the whole conversation. */
export function AttachPages({ company, conversation, open, onClose }: Omit<AttachSlotProps, "onSent">) {
  const attach = useAttachments(company, conversation);
  const page = open === "camera" ? "camera" : attach.page;
  function closeCamera() {
    if (attach.page === "camera") attach.openPage(null);
    onClose();
  }
  if (page === "camera")
    return (
      <View accessibilityViewIsModal style={styles.over}>
        <CameraScreen
          onPhoto={async (uri) => {
            await attach.addPhoto(uri); // opens the preview
            onClose();
          }}
          onPhotos={() => {
            closeCamera();
            void attach.choosePhotos();
          }}
          onClose={closeCamera}
        />
      </View>
    );
  if (page !== "preview" || !attach.chosen.length) return null;
  return (
    <View accessibilityViewIsModal style={styles.over}>
      <PreviewScreen
        files={attach.chosen}
        caption={attach.caption}
        onCaption={attach.setCaption}
        onEarlier={attach.moveEarlier}
        onRemove={attach.remove}
        onRemoveAll={attach.removeAll}
        onSend={() => void attach.sendChosen()}
        onBack={() => attach.openPage(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  parcels: { flexGrow: 0, maxHeight: 280 },
  parcelsInside: { paddingBottom: space.md },
  over: { ...StyleSheet.absoluteFill },
});
