// M7-T06: the preview of a photo in a message. It is read with the signed-in access into a file of the app,
// which is deleted when the photo leaves the screen.
import { randomUUID } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { useEffect, useState } from "react";
import { chatMediaPath, type MessageImage } from "../../../../../shared/communication/media";
import { client } from "../../../client";

export function useChatPhoto(company: string, conversation: string, image: MessageImage) {
  const [uri, setUri] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const path = chatMediaPath(company, conversation, image.id, "preview");

  useEffect(() => {
    let active = true;
    const generation = client.generation;
    const suffix = image.fileName.match(/\.(jpe?g|png|webp)$/i)?.[0] ?? "";
    const target = new File(Paths.cache, `chat-picture-${randomUUID()}${suffix}`);
    const remove = () => {
      if (target.exists) target.delete();
    };
    void File.downloadFileAsync(`${client.endpoint}/api${path}`, target, {
      headers: { Authorization: `Bearer ${client.token}` },
    })
      .then((result) => {
        if (active && generation === client.generation) setUri(result.uri);
        else remove();
      })
      .catch(() => {
        remove();
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      remove();
    };
  }, [path, image.fileName, attempt]);

  return {
    /** The file on the phone, once it is there. */
    uri,
    failed,
    retry() {
      setUri("");
      setFailed(false);
      setAttempt((n) => n + 1);
    },
  };
}
