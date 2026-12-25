import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";
import { client } from "./client";
import {
  CaptureOwner,
  type CaptureScope,
  type PreviewFile,
} from "./captureOwner";
import { chatMediaMaxBytes, chatMediaSizeMessage } from "../../shared/communication/media";
import { askSystem } from "./features/shell/systemQuestion";
export type { CaptureScope, PreviewFile } from "./captureOwner";
const owners = new Map<string, CaptureOwner>();
let epoch = 0;
let context: {
  serverOrigin: string;
  companyId: string;
  userId: string;
  ready: boolean;
  policyEpoch?: number;
} = { serverOrigin: "", companyId: "", userId: "", ready: false };
let pendingCamera: CaptureScope | null = null;
let pendingChooser = false;
let recoverableCamera: { scope: CaptureScope; generation: number } | null =
  null;
const waits = new Set<() => void>();
export function setCaptureContext(next: typeof context) {
  context = next;
  waits.forEach((fn) => fn());
}
export function clearCaptures() {
  epoch++;
  pendingCamera = null;
  recoverableCamera = null;
  for (const owner of owners.values()) owner.clear();
  owners.clear();
  waits.forEach((fn) => fn());
}
export function captureOwner(scope: CaptureScope) {
  const key = JSON.stringify(scope);
  let owner = owners.get(key);
  if (!owner) {
    owner = new CaptureOwner(scope);
    owners.set(key, owner);
  }
  return owner;
}
export function chatCaptureScope(companyId: string, conversationId: string): CaptureScope {
  return {
    serverOrigin: client.endpoint,
    companyId,
    userId: client.userId,
    targetKind: "chat",
    targetId: conversationId,
  };
}
const same = (s: Pick<CaptureScope, "serverOrigin" | "companyId" | "userId">) =>
  context.serverOrigin === s.serverOrigin &&
  context.companyId === s.companyId &&
  context.userId === s.userId;
async function ready(scope: Pick<CaptureScope, "serverOrigin" | "companyId" | "userId">) {
  if (!same(scope))
    throw Error("Capture destination changed. Choose the destination again.");
  if (context.ready) return;
  await new Promise<void>((resolve, reject) => {
    const check = () => {
      if (!same(scope)) {
        waits.delete(check);
        reject(Error("Capture destination changed."));
      } else if (context.ready) {
        waits.delete(check);
        resolve();
      }
    };
    waits.add(check);
    check();
  });
}
export async function authorizeCapture(scope: CaptureScope) {
  await ready(scope);
  if (client.endpoint !== scope.serverOrigin) throw Error("Server changed.");
  const path = `/companies/${scope.companyId}/${scope.targetKind === "chat" ? "conversations" : scope.targetKind === "task" ? "tasks" : scope.targetKind === "finance_intake" ? "finance/intakes" : "expenses"}/${scope.targetId}`;
  const source = await client.request<{ state?: string; purpose?: string }>(
    path,
  );
  if (!same(scope) || !context.ready) throw Error("Company access changed.");
  return source;
}
async function adopt(
  scope: CaptureScope,
  asset: {
    uri: string;
    fileName?: string | null;
    mimeType?: string;
    name?: string;
    size?: number;
    type?: string | null;
  },
  generation: number,
  cameraReservation = false,
): Promise<PreviewFile> {
  const name =
    asset.fileName ??
    asset.name ??
    (asset.type === "video" ? "Video.mp4" :
      asset.uri.toLowerCase().endsWith(".png") ? "Photo.png" : "Photo.jpg");
  const ext = name.toLowerCase().split(".").at(-1);
  const hintedMime = asset.mimeType === "application/octet-stream" ||
    (scope.targetKind === "chat" && asset.mimeType === "application/ogg")
    ? undefined : asset.mimeType;
  const mime =
    hintedMime ??
    (scope.targetKind === "chat" ? ({
      m4a: "audio/mp4",
      mp3: "audio/mpeg",
      wav: "audio/wav",
      ogg: "audio/ogg",
      mp4: "video/mp4",
      webm: "video/webm",
    } as Record<string, string>)[ext ?? ""] : undefined) ??
    {
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
      pdf: "application/pdf",
      txt: "text/plain",
      csv: "text/csv",
    }[ext ?? ""] ??
    "application/octet-stream";
  const file = new File(
    Paths.cache,
    "schach-capture-" + Crypto.randomUUID() + "." + (ext?.match(/^[a-z0-9]{1,6}$/)?.[0] ?? "bin"),
  );
  try {
    if (scope.targetKind === "chat" && (asset.size ?? 0) > chatMediaMaxBytes)
      throw Error(chatMediaSizeMessage);
    await new File(asset.uri).copy(file);
    const preview = {
      uri: file.uri,
      name,
      mime,
      size: file.size,
      delete: () => {
        if (file.exists) file.delete();
      },
    };
    if (generation !== epoch) throw Error("Capture access changed.");
    const source = await authorizeCapture(scope);
    if (
      cameraReservation &&
      scope.targetKind === "finance_intake" &&
      source.state !== "capture_reserved"
    )
      throw Error("Capture reservation changed before camera return.");
    if (generation !== epoch) throw Error("Capture access changed.");
    const owner = captureOwner(scope);
    owner.select(preview);
    return preview;
  } catch (e) {
    if (file.exists) file.delete();
    throw e;
  }
}
export async function captureImage(scope: CaptureScope) {
  if (pendingCamera || pendingChooser)
    throw Error("Finish the current camera capture first.");
  const generation = epoch;
  pendingCamera = scope;
  try {
    const source = await authorizeCapture(scope);
    if (
      scope.targetKind === "finance_intake" &&
      (source.purpose !== "receipt" || source.state !== "capture_reserved")
    )
      throw Error(
        "This canonical reservation is already bound. Open its existing intake flow.",
      );
    const permission = await askSystem(() => ImagePicker.requestCameraPermissionsAsync());
    if (!permission.granted)
      throw Error(
        permission.canAskAgain
          ? "Camera permission denied. Choose attachment or allow camera in system settings."
          : "Camera disabled in system settings. Choose attachment or enable Camera there.",
      );
    recoverableCamera = { scope, generation };
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      quality: 0.9,
      allowsEditing: false,
    });
    recoverableCamera = null;
    if (result.canceled) return null;
    return await adopt(scope, result.assets[0], generation, true);
  } finally {
    pendingCamera = null;
  }
}
export async function chooseCapture(scope: CaptureScope) {
  if (pendingCamera || pendingChooser)
    throw Error("Finish the current camera or file selection first.");
  pendingChooser = true;
  try {
    const generation = epoch;
    await authorizeCapture(scope);
    const result = await DocumentPicker.getDocumentAsync({
      // Expo Go scopes FileSystem to the current experience. Android's document
      // URI grant lets us copy directly into that private scope.
      copyToCacheDirectory: scope.targetKind !== "chat" || Platform.OS !== "android",
      multiple: false,
      type: [
        "image/jpeg",
        "image/png",
        "image/webp",
        "application/pdf",
        "text/plain",
        "text/csv",
        ...(scope.targetKind === "chat" ? ["audio/*", "video/mp4", "video/webm"] : []),
      ],
    });
    if (result.canceled) return null;
    return await adopt(scope, result.assets[0], generation);
  } finally {
    pendingChooser = false;
  }
}
export async function chooseChatGallery(scope: CaptureScope) {
  if (pendingCamera || pendingChooser)
    throw Error("Finish the current camera or file selection first.");
  pendingChooser = true;
  try {
    const generation = epoch;
    await authorizeCapture(scope);
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images", "videos"],
      quality: 0.9,
      allowsMultipleSelection: false,
    });
    if (result.canceled) return null;
    return await adopt(scope, result.assets[0], generation);
  } finally {
    pendingChooser = false;
  }
}
export async function recoverCamera() {
  const result = await ImagePicker.getPendingResultAsync();
  if (!result || "code" in result || result.canceled) return;
  const pending = recoverableCamera;
  recoverableCamera = null;
  if (!pending)
    throw Error(
      "Camera returned without its original destination. Choose the destination and capture again.",
    );
  return adopt(pending.scope, result.assets[0], pending.generation, true);
}
export async function appendCapture(scope: CaptureScope, file: PreviewFile) {
  if (scope.targetKind === "finance_intake")
    throw Error("Stage finance intake through its exact content binding flow.");
  await authorizeCapture(scope);
  await client.appendFile(
    `/companies/${scope.companyId}/${scope.targetKind === "task" ? "tasks" : "expenses"}/${scope.targetId}/${scope.targetKind === "task" ? "attachments" : "receipts"}`,
    new File(file.uri),
    file.name,
  );
}

// This content-free intent survives ordinary picker background, but never a
// principal/policy reset. Request generations still fence each fresh API read.
export function companyFileIntent(
  origin: string,
  companyId: string,
  userId: string,
  policyEpoch = context.policyEpoch ?? 0,
) {
  return {
    serverOrigin: origin,
    companyId,
    userId,
    policyEpoch,
    captureEpoch: epoch,
  };
}
export const financeFileIntent = companyFileIntent;

export async function authorizeCompanyLogoFile(intent: ReturnType<typeof companyFileIntent>) {
  await ready(intent);
  if (intent.captureEpoch !== epoch || intent.policyEpoch !== (context.policyEpoch ?? 0) || client.endpoint !== intent.serverOrigin)
    throw Error("Company access changed while choosing the logo.");
  const result = await client.request<{ me: { role: string } }>(`/companies/${encodeURIComponent(intent.companyId)}/bootstrap`);
  if (!same(intent) || !context.ready || intent.captureEpoch !== epoch || intent.policyEpoch !== (context.policyEpoch ?? 0))
    throw Error("Company access changed while choosing the logo.");
  if (!["founder", "ceo", "admin"].includes(result.me.role))
    throw Error("Only company administrators can update the company logo.");
}
export async function authorizeFinanceFile(
  intent: ReturnType<typeof financeFileIntent>,
  purpose: "receipt" | "statement",
) {
  const sameIntent = () =>
    same(intent) &&
    intent.captureEpoch === epoch &&
    intent.policyEpoch === (context.policyEpoch ?? 0) &&
    client.endpoint === intent.serverOrigin;
  if (!sameIntent())
    throw Error("Company access changed while choosing the file.");
  if (!context.ready)
    await new Promise<void>((resolve, reject) => {
      const check = () => {
        if (!sameIntent()) {
          waits.delete(check);
          reject(Error("Company access changed while choosing the file."));
        } else if (context.ready) {
          waits.delete(check);
          resolve();
        }
      };
      waits.add(check);
      check();
    });
  const generation = client.generation;
  await client.request(
    `/companies/${intent.companyId}/${purpose === "statement" ? "finance/statement-imports" : "finance/intakes"}`,
  );
  if (!sameIntent() || !context.ready || generation !== client.generation)
    throw Error("Company access changed while choosing the file.");
}

// File import is picked before exact reserve. It stays owned, ephemeral and
// undisclosed until the server creates the real authorized content-bound ID.
export async function chooseFinanceFile(
  origin: string,
  companyId: string,
  userId: string,
  purpose: "receipt" | "statement",
) {
  if (pendingCamera || pendingChooser)
    throw Error("Finish the current camera capture first.");
  const intent = financeFileIntent(origin, companyId, userId);
  const current = () =>
    context.serverOrigin === origin &&
    context.companyId === companyId &&
    context.userId === userId &&
    context.ready &&
    intent.captureEpoch === epoch;
  if (!current()) throw Error("Check current company access first.");
  pendingChooser = true;
  try {
    const result = await DocumentPicker.getDocumentAsync({
      copyToCacheDirectory: true,
      multiple: false,
      type:
        purpose === "statement"
          ? ["text/csv", "text/comma-separated-values", "application/csv"]
          : ["image/jpeg", "image/png", "application/pdf"],
    });
    if (result.canceled) return null;
    const asset = result.assets[0],
      name = asset.name;
    const file = new File(
      Paths.cache,
      "schach-capture-" + Crypto.randomUUID() + "." + name.split(".").at(-1),
    );
    try {
      new File(asset.uri).copy(file);
      await authorizeFinanceFile(intent, purpose);
      if (
        file.size < 1 ||
        file.size > (purpose === "statement" ? 8 : 10) * 1048576
      )
        throw Error("Choose a nonempty bounded file.");
      return {
        uri: file.uri,
        name,
        mime:
          purpose === "statement"
            ? "text/csv"
            : (asset.mimeType ?? "application/octet-stream"),
        size: file.size,
        delete: () => {
          if (file.exists) file.delete();
        },
      } as PreviewFile;
    } catch (e) {
      if (file.exists) file.delete();
      throw e;
    }
  } finally {
    pendingChooser = false;
  }
}
