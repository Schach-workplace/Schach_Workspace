// T045: the web client of live captions and transcripts. The rules and views
// are shared (shared/communication/callCaptions); this binds them to the web
// API client, the company socket and the browser's storage.
import { request } from '../data/api';
import {
  captionApi,
  captionDisplay,
  type CaptionApi,
  type CaptionDisplayStorage,
} from '../../../shared/communication/callCaptions';

/** Requests go straight to the API: a 404 here must not read as losing the room. */
export const webCaptionApi = (company: string): CaptionApi =>
  captionApi(company, (path, method, body) => request(path, { method, body }));

export const CAPTION_DISPLAY_KEY = 'schach.workspace.captionDisplay';

const local = <T,>(use: (storage: Storage) => T): T | undefined => {
  try {
    return use(globalThis.localStorage);
  } catch {
    // Private mode or blocked storage: the choice lives for this page only.
    return undefined;
  }
};

const displayStorage: CaptionDisplayStorage = {
  read: () => local((storage) => storage.getItem(CAPTION_DISPLAY_KEY)),
  write: (value) => void local((storage) => storage.setItem(CAPTION_DISPLAY_KEY, value)),
  clear: () => void local((storage) => storage.removeItem(CAPTION_DISPLAY_KEY)),
};

/** Loads the remembered size, contrast and announcement choice once per page. */
export const loadCaptionDisplay = () => captionDisplay.configure(displayStorage);
