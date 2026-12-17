// T045: the native client of live captions and transcripts. The rules and
// views are shared (shared/communication/callCaptions); this binds them to
// the native API client and device storage.
import { client } from "./client";
import {
  captionApi,
  captionDisplay,
  type CaptionApi,
  type CaptionDisplayStorage,
} from "../../shared/communication/callCaptions";

export const nativeCaptionApi = (company: string): CaptionApi =>
  captionApi(company, (path, method, body) => client.request<unknown>(path, method, body));

const KEY = "schach.captionDisplay";
const store = () => import("expo-secure-store");
// Unavailable storage: the choice lives for this session only.
const displayStorage: CaptionDisplayStorage = {
  read: async () => (await store()).getItemAsync(KEY).catch(() => null),
  write: async (value) => (await store()).setItemAsync(KEY, value),
  clear: async () => (await store()).deleteItemAsync(KEY),
};

/** Loads the remembered size, contrast and announcement choice once. */
export const loadCaptionDisplay = () => captionDisplay.configure(displayStorage);
