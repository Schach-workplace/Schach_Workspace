import { useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { chatMediaPath } from "../../../../../shared/communication/media";
import { client } from "../../../client";
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { Screen } from "../../../ui/Screen";
import { color, space, text } from "../../../ui/theme";
import { VideoPlayer } from "../../../ui/VideoPlayer";
import type { Message } from "../../shell/workspaceTypes";
import { useChatPhoto } from "../logic/useChatPhoto";
import { sentAt, viewsOf, type OpenedFile } from "./openedFile";
import { chatKey } from "./saveResult";
import { useBackKey } from "./useBackKey";
import { useFileActions } from "./useFileActions";
import { ViewerBar } from "./ViewerBar";
import { ZoomPhoto, type ZoomPhotoProps } from "./ZoomPhoto";

export type PhotoScreenProps = {
  company: string;
  conversation: string;
  message: Message;
  mediaId: string; // the photo or video that was tapped
  name: string; // who sent it
  onBack: () => void;
  onReply?: () => void; // left out without the right to write
  onForward?: () => void; // left out when this chat does not allow it
};

// M7-T09.1: a photo or a video over the whole page. The other photos of the same message are one step away
export function PhotoScreen({ company, conversation, message, mediaId, name, onBack, onReply, onForward }: PhotoScreenProps) {
  useBackKey(onBack);
  const views = viewsOf(message);
  const [shown, setShown] = useState(mediaId);
  const [lost, setLost] = useState<readonly string[]>([]); // the server said so while the page was open
  const actions = useFileActions(chatKey(company, conversation), (path) => setLost((before) => [...before, path]));
  const index = Math.max(0, views.findIndex(({ id }) => id === shown));
  const view = views.at(index);
  const path = chatMediaPath(company, conversation, shown, "download");
  const gone = !view || view.gone || lost.includes(path);
  const previous = views.at(index - 1);
  const next = views.at(index + 1);
  const toPrevious = index > 0 && previous ? () => setShown(previous.id) : undefined;
  const toNext = next ? () => setShown(next.id) : undefined;
  const save = gone ? undefined : () => void actions.save({ path, name: view.name });

  return (
    <Screen
      title={name}
      topBar={{
        subtitle: [views.length > 1 ? `${index + 1} of ${views.length}` : "", sentAt(message)].filter(Boolean).join(", "),
        onBack,
        backLabel: "Back to chat",
        actions: [
          ...(toPrevious ? [{ icon: icons.previous, label: "Previous photo", onPress: toPrevious }] : []),
          ...(toNext ? [{ icon: icons.open, label: "Next photo", onPress: toNext }] : []),
        ],
      }}
      scroll={false}
      contentStyle={styles.stage}
      strip={
        onReply || onForward || save ? (
          <ViewerBar onReply={onReply} onForward={onForward} onSave={save} saving={actions.saving} />
        ) : undefined
      }
      testID="chat-photo"
    >
      {gone ? (
        <View style={styles.note}>
          <Notice icon={icons.missing} text="File is no longer available" />
        </View>
      ) : view.kind === "video" ? (
        <VideoPlayer
          key={view.id}
          uri={`${client.endpoint}/api${chatMediaPath(company, conversation, view.id, "preview")}`}
          headers={{ Authorization: `Bearer ${client.token}` }}
          name={`Video from ${name}`}
        />
      ) : (
        <Photo
          key={view.id}
          company={company}
          conversation={conversation}
          file={view}
          onPrevious={toPrevious}
          onNext={toNext}
        />
      )}
    </Screen>
  );
}

type PhotoProps = Pick<ZoomPhotoProps, "onPrevious" | "onNext"> & {
  company: string;
  conversation: string;
  file: OpenedFile;
};

function Photo({ company, conversation, file, ...steps }: PhotoProps) {
  const { uri, failed, retry } = useChatPhoto(company, conversation, { id: file.id, fileName: file.name });
  const [broken, setBroken] = useState(false);
  if (failed || broken)
    return (
      <View style={styles.note}>
        <Notice
          kind="red"
          text="The photo did not load. Check your connection."
          action={{
            label: "Try again",
            onPress: () => {
              setBroken(false);
              retry();
            },
          }}
        />
      </View>
    );
  if (!uri)
    return (
      <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading photo" style={styles.wait}>
        <ActivityIndicator size="large" color={color.onBar} />
        <Text style={styles.waitWords}>Loading photo</Text>
      </View>
    );
  return <ZoomPhoto uri={uri} onFail={() => setBroken(true)} {...steps} />;
}

const styles = StyleSheet.create({
  stage: { backgroundColor: color.photoStage, justifyContent: "center" },
  note: { padding: space.lg },
  wait: { alignItems: "center", gap: space.wide },
  waitWords: { ...text.label, color: color.onBar },
});
