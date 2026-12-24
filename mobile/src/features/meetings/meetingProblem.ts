// M9-T03.1: what a refused or failed meeting request means for the page.
import { meetingErrorText, meetingNeedsRefresh } from "../../../../shared/communication/meetings";
import { NativeApiError } from "../../client";
import { isRefused, notAvailableText } from "../shell/accessRule";
import { meetingRefusalWords } from "./meetingWords";

export interface MeetingProblem {
  text: string;
  /** The meeting changed meanwhile: loading it again solves it. */
  refresh: boolean;
  /** The code of the server. The new pages take their words from it, see problemWords. */
  code?: string;
}

/** The sentence of the new pages (G-MEET-D04). The old pages show `text`. */
export const problemWords = ({ code, text }: MeetingProblem) => meetingRefusalWords(code, text);

export function problemOf(e: unknown, fallback: string): MeetingProblem {
  if (e instanceof NativeApiError)
    return { text: meetingErrorText(e.code, e.message || fallback), refresh: meetingNeedsRefresh(e.code), code: e.code };
  return { text: (e as Error)?.message || fallback, refresh: false };
}

/** For reading a meeting: a refusal means that it is gone for this person. */
export function readProblemOf(e: unknown, fallback: string): MeetingProblem {
  return isRefused(e) ? { text: notAvailableText, refresh: false } : problemOf(e, fallback);
}
