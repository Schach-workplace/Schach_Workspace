// The native client of meeting minutes. The states, the words and the paths are shared
// (shared/communication/meetingMinutes); this binds them to the native API client.
import { client } from "./client";
import { minutesApi, type MinutesApi } from "../../shared/communication/meetingMinutes";

export const nativeMinutesApi = (company: string): MinutesApi =>
  minutesApi(company, (path, method, body) => client.request<unknown>(path, method, body));
