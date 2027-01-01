import type { MessageAutomation } from '../../../shared/communication/attribution';
import type { MessageImage, MessageRecording } from '../../../shared/communication/media';
import type { MessageForward } from '../../../shared/communication/scheduling';
import type { ExternalAuthor } from '../../../shared/communication/externalChannels';

export interface Conversation {
  peerId?: string;
  peerName?: string;
  postingBlocked?: boolean;
  blockedByYou?: boolean;
  id: string;
  companyId: string;
  title: string;
  kind: 'dm' | 'group' | 'channel';
  public: boolean;
  forwarding: 'deny' | 'selected';
  version: number;
  archived: boolean;
  createdBy: string;
  createdAt: string;
  // T019: placement and channel details (absent on older servers).
  spaceId?: string | null;
  categoryId?: string | null;
  topic?: string;
  description?: string;
  icon?: string;
  position?: number;
  postingPolicy?: 'open' | 'announcement';
  /** T020 (T002.01): public channel history; absent on older servers (full). */
  historyVisibility?: 'full' | 'from_join';
  /** T022: "forum" channels list top-level messages as topics; absent is chat. */
  layout?: 'chat' | 'forum';
  /** T022: tags a forum offers its topics (absent when none). */
  forumTags?: string[];
  /** T052: someone outside the company can read this channel, or is invited. */
  externalShared?: boolean;
  /** Rights for this room from GET /conversations/{id}; the server enforces them. */
  permissions?: RoomPermissions;
}
export type { RoomPermissions } from '../../../shared/communication/spaces';
import type { RoomPermissions } from '../../../shared/communication/spaces';
export interface Message {
  mediaIds?: string[];
  images?: MessageImage[];
  recordings?: MessageRecording[];
  unavailableMediaIds?: string[];
  /** Deleted by the person who sent them. They stay in mediaIds. */
  deletedMediaIds?: string[];
  mentionIds?: string[];
  mentionAll?: boolean;
  id: string;
  conversationId: string;
  senderId: string;
  clientMessageId: string;
  body: string;
  /** T021: the body's grammar; absent is legacy plain text. */
  format?: string;
  /** T027: the source of a forwarded copy, as this reader may see it. */
  forwardedFrom?: MessageForward;
  /** T050: set when a workflow posted the message (its publisher is the sender). */
  automation?: MessageAutomation;
  /** T052: the author is an external guest, not a company member. */
  external?: ExternalAuthor;
  /** Who reacted with what, counted. Older servers send nothing. */
  reactions?: readonly { emoji: string; count: number; reacted: boolean }[];
  replyToId: string;
  sequence: number;
  revision: number;
  removed: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface Member {
  displayName?: string;
  userId: string;
  role: 'owner' | 'moderator' | 'member' | 'viewer';
  active: boolean;
  historyFromSequence: number;
  epoch: number;
  readSequence: number;
}
