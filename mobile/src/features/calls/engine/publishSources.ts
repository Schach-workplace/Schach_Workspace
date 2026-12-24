import { parseCallMeeting } from "../../../../../shared/communication/callPermissions";

/**
 * T039: what a grant may publish: the T032 list, or the meeting's list from
 * a server that sends only that (both are the same moderated list). Absent
 * from older servers: everything the call kind allows.
 */
export function grantPublishSources(grant: { publish?: unknown; meeting?: unknown }): string[] | undefined {
  const listed = (grant.publish as { sources?: unknown } | undefined)?.sources;
  if (Array.isArray(listed)) return listed.filter((source): source is string => typeof source === "string");
  return parseCallMeeting(grant.meeting)?.publishSources;
}
