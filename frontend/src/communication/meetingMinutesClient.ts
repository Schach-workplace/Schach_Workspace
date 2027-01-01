// The web client of meeting minutes. The states, the words and the paths are shared
// (shared/communication/meetingMinutes); this binds them to the web API client.
import { request } from '../data/api';
import { minutesApi, type MinutesApi } from '../../../shared/communication/meetingMinutes';

/** Requests go straight to the API: a 404 here is an older server, not a lost room. */
export const webMinutesApi = (company: string): MinutesApi =>
  minutesApi(company, (path, method, body) => request(path, { method, body }));
