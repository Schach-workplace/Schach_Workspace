export type MessageImage = { id: string; fileName: string };

export function chatMediaPath(
  company: string,
  conversation: string,
  id: string,
  action: "download" | "preview",
) {
  return `/companies/${encodeURIComponent(company)}/conversations/${encodeURIComponent(conversation)}/media/${encodeURIComponent(id)}/${action}`;
}
