import { client } from "./client";
import type { RetentionEffect } from "../../shared/communication/policy";

/** What a change deletes, counted by the server. Without real numbers nothing may be saved. */
export async function previewRetention(path: string, change: object): Promise<RetentionEffect> {
  const effect = await client.request<RetentionEffect>(path + "/preview", "POST", change);
  if (!effect?.confirmation || !Array.isArray(effect.impact) || !Number.isSafeInteger(effect.total) || effect.total < 0)
    throw Error("No deletion preview available. Refresh and try again.");
  return effect;
}
