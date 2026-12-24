// The fingerprint of a chosen file. The server takes only the exact file that was announced with it.
import * as Crypto from "expo-crypto";
import { File } from "expo-file-system";

export async function fileHash(uri: string): Promise<string> {
  const bytes = await new File(uri).bytes();
  const hash = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, new Uint8Array(bytes));
  return Array.from(new Uint8Array(hash), (one) => one.toString(16).padStart(2, "0")).join("");
}
