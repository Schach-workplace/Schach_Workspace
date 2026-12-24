import type { MessageImage } from "../../../../shared/communication/media";
import { useChatPhoto } from "./logic/useChatPhoto";
import { PhotoBubble, type PhotoBubbleProps } from "./parts/PhotoBubble";

export type ChatPhotoProps = Omit<PhotoBubbleProps, "source" | "photo" | "onRetry"> & {
  company: string;
  conversation: string;
  image: MessageImage;
};

// A photo of a message, read from the server with the access of this person
export function ChatPhoto({ company, conversation, image, ...bubble }: ChatPhotoProps) {
  const { uri, failed, retry } = useChatPhoto(company, conversation, image);
  return (
    <PhotoBubble {...bubble} source={uri ? { uri } : undefined} photo={failed ? "failed" : "ready"} onRetry={retry} />
  );
}
