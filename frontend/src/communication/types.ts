import type { MessageImage, MessageRecording } from '../../../shared/communication/media';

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
}
export interface Message {
  mediaIds?: string[];
  images?: MessageImage[];
  recordings?: MessageRecording[];
  unavailableMediaIds?: string[];
  mentionIds?: string[];
  mentionAll?: boolean;
  id: string;
  conversationId: string;
  senderId: string;
  clientMessageId: string;
  body: string;
  /** T021: the body's grammar; absent is legacy plain text. */
  format?: string;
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
