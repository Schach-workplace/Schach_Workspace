// M11-T31.1, from src/KnowledgeTabs.tsx: how files, boards and notes of a chat reach the server and the phone.
// A link carries only IDs. Opening one always goes through the reader's own access to the chat.
import { Share } from "react-native";
import { boardRefusalText, type BoardTransport } from "../../../../../shared/communication/boards";
import { knowledgeLink, type JsonGet, type KnowledgeLinkTarget } from "../../../../../shared/communication/channelFiles";
import { client } from "../../../client";
import { downloadPath } from "../logic/mediaDownload";

export type KnowledgeAnswer = Awaited<ReturnType<BoardTransport>>;

/** A BoardTransport over the signed-in client; a network failure is status 0. */
export function knowledgeTransport(companyId: string): BoardTransport {
  return (method, path, body) => client.requestKnowledge(companyId, method, path, body);
}

/** A throwing JSON read over a transport (for resolveFileLink). */
export function jsonGet(transport: BoardTransport): JsonGet {
  return async <T>(path: string) => {
    const answer = await transport("GET", path);
    if (answer.status >= 200 && answer.status < 300) return answer.body as T;
    const message =
      answer.status === 0
        ? "The file could not be checked. Check the connection and try again."
        : answer.body?.error?.message || "";
    throw Object.assign(new Error(message), { status: answer.status });
  };
}

/** Downloads a company path (relative to /companies/{cid}) and opens it in the system share sheet. */
export type KnowledgeDownload = (companyPath: string, fileName: string) => Promise<void>;
export type KnowledgeShare = (message: string) => Promise<void>;

function safeName(id: string, fileName: string) {
  const name = fileName.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, 80);
  return name ? `${id}-${name}` : id;
}

export const phoneDownload =
  (companyId: string): KnowledgeDownload =>
  (path, fileName) =>
    downloadPath(`/companies/${encodeURIComponent(companyId)}${path}`, safeName(String(Date.now()), fileName));

export const phoneShare: KnowledgeShare = async (message) => {
  await Share.share({ message });
};

export const LINK_SHARED = "Link ready to share. Only people who can read this conversation can open it.";
export const SHARE_FAILED = "Sharing is not available on this device.";

/** true: the share sheet of the phone was there. */
export async function shareLinkTo(
  { origin, companyId, share }: Pick<KnowledgeRoom, "origin" | "companyId" | "share">,
  target: KnowledgeLinkTarget,
): Promise<boolean> {
  const link = knowledgeLink(origin, companyId, target);
  return (
    !!link &&
    (await share(link).then(
      () => true,
      () => false,
    ))
  );
}

/** Why the server refused, in its own words when it has some. */
export function refusal(answer: KnowledgeAnswer, offline: string): string {
  if (answer.status === 0) return offline;
  return boardRefusalText(answer.status, answer.body?.error?.code, answer.body?.error?.message);
}

/** Everything that the files and boards of one chat need. Tests give their own server and phone. */
export interface KnowledgeRoom {
  companyId: string;
  userId: string;
  conversationId: string;
  origin: string;
  transport: BoardTransport;
  download: KnowledgeDownload;
  share: KnowledgeShare;
}
