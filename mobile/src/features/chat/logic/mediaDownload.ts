// M7-T02.3: opens a file of the server on the phone. It is read with the signed-in access, handed to the
// share sheet of the phone, and never kept: the copy is deleted afterwards, also after a failure.
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { client } from "../../../client";

/** @param name the name of the file on the phone, without folders. */
export async function downloadPath(path: string, name: string) {
  const generation = client.generation;
  const target = new File(Paths.cache, name);
  try {
    const file = await File.downloadFileAsync(client.endpoint + "/api" + path, target, {
      headers: { Authorization: "Bearer " + client.token },
      idempotent: true,
    });
    if (generation !== client.generation) throw new Error("Company access changed.");
    if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri);
    else throw new Error("This device cannot open the file.");
  } finally {
    if (target.exists) target.delete();
  }
}

/** Opens a file, photo, video or voice note of a message. */
export async function downloadMedia(company: string, conversation: string, id: string) {
  return downloadPath(`/companies/${company}/conversations/${conversation}/media/${id}/download`, id);
}
