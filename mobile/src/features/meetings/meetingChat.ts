// M9-T06.2: the rules of shared/communication/meetingPeople.ts with the connection of the app.
import * as rules from "../../../../shared/communication/meetingPeople";
import type { MeetingRoom } from "../../../../shared/communication/meetings";
import { client, NativeApiError } from "../../client";
import { isRefused } from "../shell/accessRule";

export { directChat, groupChats } from "../../../../shared/communication/meetingPeople";

const api: rules.MeetingApi = {
  request: (path, method, body) => (method ? client.request(path, method, body) : client.request(path)),
  isRefused,
};
export const chatsWithAll = (
  company: string,
  rooms: readonly MeetingRoom[],
  people: readonly string[],
  known: Map<string, readonly string[]>,
) => rules.chatsWithAll(api, company, rooms, people, known);
export const chatForPeople = (company: string, people: readonly { id: string; name: string }[]) =>
  rules.chatForPeople(api, company, people);

/** No answer: the server may have done it. */
export const answerLost = (error: unknown) => !(error instanceof NativeApiError);
