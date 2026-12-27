// T018.02: the module-level stores both clients share. Importing this module
// registers them with the scope reset registry; each client adds its own stores
// (realtime sockets, captures, remembered preferences) next to its call sites.
import { clearAllBusinessAttempts } from "../business/attempts";
import { clearAllDrafts } from "./drafts";
import { clearCompanyPeople } from "./companyPeople";
import { clearExportRetryKeys } from "./exportSelection";
import { clearRoomInvitationCache } from "./membership";
import { clearMeetingDrafts } from "./meetings";
import { clearMessageCapabilities } from "./messageCapabilities";
import { clearAllPresence } from "./presence";
import { registerScopeReset } from "./scopeReset";
import { clearRecentSearches } from "./search";
import { clearNavCache } from "./spaces";
import { clearScheduledMessages } from "./scheduling";
import { offlineStore } from "./offline";
import { mediaUploads } from "./resumableUpload";
import { clearCallDevicePreferences } from "./callDevices";
import { resetNativeCalls } from "./nativeCallMirror";
import { clearChannelFiles } from "./channelFiles";
import { clearBoardReplicas } from "./boards";
import { captionDisplay } from "./callCaptions";

/** Store names registered by this module, in order. */
export const sharedScopeStores = [
  "drafts",
  "business_attempts",
  "export_retry_keys",
  "message_capabilities",
  "connect_nav",
  "recent_searches",
  "presence",
  "offline_queue",
  "room_invitations",
  "scheduled_messages",
  "media_uploads",
  "meeting_drafts",
  "call_devices",
  "native_calls",
  "channel_files",
  "boards",
  "caption_display",
  "company_people",
];

// Drafts carry message bodies, history positions and checkpoints.
registerScopeReset("drafts", () => clearAllDrafts());
// Frozen retry intents carry form payloads of the previous actor.
registerScopeReset("business_attempts", () => clearAllBusinessAttempts());
// Frozen export keys are scoped by company and conversation ID.
registerScopeReset("export_retry_keys", () => clearExportRetryKeys());
// T021: negotiated message formats, keyed by server, company and user.
registerScopeReset("message_capabilities", () => clearMessageCapabilities());
// T019: the last navigation snapshot (space and category names, favorites).
registerScopeReset("connect_nav", () => clearNavCache());
// T023: recent search queries (the user's own words) per company and user.
registerScopeReset("recent_searches", () => clearRecentSearches());
// T025: received presence, last seen and typing of the previous scope.
registerScopeReset("presence", () => clearAllPresence());
// T024: queued sends in memory and every durable draft and queue record on
// the device (the vault is wiped, key first). Every reason clears it.
registerScopeReset("offline_queue", (reason) => offlineStore.reset(reason));
// T020: the invitee's pending room invitations (private room titles).
registerScopeReset("room_invitations", () => clearRoomInvitationCache());
// T027: the sender's scheduled messages (unsent text, room IDs).
registerScopeReset("scheduled_messages", () => clearScheduledMessages());

// T047: resumable uploads in flight are aborted and forgotten; the server
// expires and reconciles what was left (every reason clears it).
registerScopeReset("media_uploads", () => mediaUploads.reset());
// T036: unsent meeting forms (titles, invitees) and their retry keys.
registerScopeReset("meeting_drafts", () => clearMeetingDrafts());
// T032.01: remembered microphone, camera, speaker and audio route per user on
// this device. A device preference, not company data: it survives a company
// switch and a hard denial; sign-out forgets it (labels can name a person's
// headset).
registerScopeReset("call_devices", (reason) => {
  if (reason === "logout") clearCallDevicePreferences();
});
// T030: calls shown by the OS call surface (Android Telecom). Logout and a
// hard denial end them and disarm the surface; a company switch keeps them.
registerScopeReset("native_calls", (reason) => resetNativeCalls(reason));
// T048: the files tab cache (file names of private rooms) and open board
// replicas (room content and unsent edits); every reason clears both.
registerScopeReset("channel_files", () => clearChannelFiles());
registerScopeReset("boards", () => clearBoardReplicas());
// T045.04: caption size, contrast and announcements. A device preference like
// call_devices; sign-out forgets it (it can tell about a person's needs).
registerScopeReset("caption_display", (reason) => {
  if (reason === "logout") captionDisplay.reset();
});

export {
  registerScopeReset,
  registeredScopeResets,
  resetConnectScope,
  type ScopeResetReason,
} from "./scopeReset";
// Names and job titles of all colleagues, read for the meetings of one company.
registerScopeReset("company_people", () => clearCompanyPeople());
