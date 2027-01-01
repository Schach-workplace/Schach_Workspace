import type { MessageAutomation } from "../../../../shared/communication/attribution";
import type { MessageForward } from "../../../../shared/communication/scheduling";
import type { BreakoutPlace } from "../../../../shared/communication/breakouts";
import type { CallRecordingView } from "../../../../shared/communication/callRecording";
import type { ExternalAuthor } from "../../../../shared/communication/externalChannels";
import type { MessageImage, MessageRecording, MessageDocument } from "../../../../shared/communication/media";
import type { RoomPermissions } from "../../../../shared/communication/spaces";
import type { TaskAssignment } from "../../../../shared/taskAssignment";
export interface Conversation {
  peerId?: string;
  peerName?: string;
  postingBlocked?: boolean;
  blockedByYou?: boolean;
  public: boolean;
  id: string;
  title: string;
  kind: string;
  archived: boolean;
  version: number;
  forwarding: string;
  // T019 (additive): channel metadata and placement, and the server's
  // decision of what this user may do in the room (conversation read only).
  spaceId?: string | null;
  categoryId?: string | null;
  topic?: string;
  description?: string;
  icon?: string;
  position?: number;
  postingPolicy?: "open" | "announcement";
  /** T020 (T002.01): public channel history; absent on older servers (full). */
  historyVisibility?: "full" | "from_join";
  /** T022.03 (additive): "forum" channels list root messages as topics. */
  layout?: "chat" | "forum";
  /** T022.03: the tags a forum offers its topics. */
  forumTags?: string[];
  /** T052: someone outside the company can read this channel, or is invited. */
  externalShared?: boolean;
  // post = send; react/removeOwn stay open to readers of announcement
  // channels; call is moderators-only there (T019 review item 6).
  permissions?: RoomPermissions;
}
export interface Message {
  conversationId: string;
  clientMessageId?: string;
  mentionIds?: string[];
  mentionAll?: boolean;
  id: string;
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
  sequence: number;
  revision: number;
  removed: boolean;
  senderId: string;
  mediaIds: string[];
  images?: MessageImage[];
  recordings?: MessageRecording[];
  documents?: MessageDocument[];
  unavailableMediaIds?: string[];
  /** Deleted by the person who sent them. They stay in mediaIds. */
  deletedMediaIds?: string[];
  replyToId: string;
  createdAt: string;
}
export interface Person {
  membershipId: string;
  employeeId?: string;
  email: string;
  title: string;
  capacityHours: number;
  membershipVersion: number;
  memberAccessEpoch: number;
  companyPermissionEpoch: number;
  managerId: string;
  id: string;
  name: string;
  role: string;
  active: boolean;
  departmentId: string;
}
export interface NativeExpense {
  id: string;
  code?: string;
  title: string;
  description: string;
  status: string;
  version: number;
  amountMinor: number;
  currency: string;
  createdBy: string;
  departmentId: string;
  categoryId?: string;
  vendor: string;
  invoiceNumber: string;
  expenseDate: string;
  receiptExceptionReason: string;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
  budgetOverrideReason?: string;
  paidBy?: string;
  paidDate?: string;
  paymentMethod?: string;
  paymentReference?: string;
  projectId?: string;
  taskId?: string;
  receipts: { id: string; fileName: string }[];
}
export interface WorkTask {
  assignment?: TaskAssignment;
  comments?: { id: string; body: string; userId?: string; createdAt?: string }[];
  timeEntries?: { id: string; userId: string; hours: number; date: string; note: string }[];
  checklist?: { id: string; text: string; done: boolean }[];
  createdBy?: string;
  departmentId?: string;
  code?: string;
  projectId?: string;
  parentId?: string;
  collaborators?: string[];
  dependencies?: string[];
  tags?: string[];
  priority?: string;
  progress?: number;
  estimatedHours?: number;
  estimateProvided?: boolean;
  collaboratorHours?: Record<string, number>;
  actualHours?: number;
  recurrence?: string;
  blockerReason?: string;
  deadlineChangeReason?: string;
  createdAt?: string;
  completedAt?: string;
  startDate?: string;
  originalDeadlineMode?: string;
  originalDueTimezone?: string;
  attachments: { id: string; fileName: string; uploadedBy?: string; createdAt?: string; size?: number }[];
  description: string;
  id: string;
  title: string;
  status: string;
  version: number;
  ownerId: string;
  reviewerId: string;
  requiresApproval: boolean;
  deadlineMode: string;
  dueDate: string;
  dueAt: string;
  dueTimezone: string;
  originalDueAt: string;
  originalDueDate: string;
}
export interface TaskActivity {
  id: string;
  taskId: string;
  userId: string;
  action: string;
  detail: string;
  createdAt: string;
}
export interface WorkCompany {
  id: string;
  name?: string;
  slug?: string;
  industry?: string;
  color?: string;
  logoId?: string;
  timezone: string;
  currency: string;
  fiscalYearStartMonth?: number;
}
export interface WorkDepartment {
  id: string;
  name: string;
  headId?: string;
  plannedHeadInvitationId?: string;
  plannedHeadEmployeeId?: string;
  description?: string;
  color?: string;
  version?: number;
}
export interface WorkData {
  taskAssignments?: {
    collaborators?: Pick<Person, "id" | "name" | "departmentId">[];
    owners: (Pick<Person, "id" | "name" | "departmentId"> & { reviewerId: string })[];
    departments: Pick<WorkDepartment, "id" | "name">[];
  };
  peopleBulkImportEnabled?: boolean;
  financeScope?: "none" | "personal" | "department" | "company";
  /** Changes when the rights of this person can have changed. serverBasis changes with every person of the company. */
  readBasis?: string;
  serverBasis?: string;
  tasks: WorkTask[];
  people: Person[];
  departments: WorkDepartment[];
  projects?: { id: string; name: string; departmentId?: string }[];
  activities?: TaskActivity[];
  expenseCategories: NativeExpenseCategory[];
  budgets?: NativeBudget[];
  expenses: NativeExpense[];
  notificationTotal?: number;
  notificationUnread?: number;
  notifications?: {
    id: string;
    taskId?: string;
    expenseId?: string;
    title: string;
    body: string;
    read: boolean;
    createdAt: string;
  }[];
  me: Person;
  company: WorkCompany;
}
export interface NativeExpenseCategory {
  id: string;
  name: string;
  active: boolean;
  color?: string;
  receiptRequired?: boolean;
  version?: number;
}
export interface NativeBudget {
  id: string;
  departmentId: string;
  name: string;
  amountMinor: number;
  currency: string;
  startDate: string;
  endDate: string;
  status: string;
  notes: string;
  version: number;
}
export interface CallConnection {
  token: string;
  url: string;
  canEnd?: boolean;
  /** T042: the meeting room this connection is for (null: not a meeting). */
  place?: BreakoutPlace | null;
  call: {
    id: string;
    kind: string;
    version: number;
    conversationId?: string;
    createdBy?: string;
    /** T028 canonical phase and end reason (absent from older servers). */
    phase?: string;
    endReason?: string;
    /** T034: "huddle" or "voice_room" for a session that rings nobody. */
    mode?: string;
    voiceRoomId?: string;
    sessionGeneration?: number;
    /** T043: a stage session; its people join muted, most as listeners. */
    stage?: boolean;
  };
  /** T028: this device's answer reservation (absent from older servers). */
  participant?: { reservationId?: string; state?: string; deviceEpoch?: number };
  /** The registered device the token was issued to (set by the client). */
  deviceId?: string;
  /** T031: the call's company when it was answered through CallKit, which
   * can differ from the selected company (or precede any, in the background). */
  companyId?: string;
  /** T029.01: ICE routes of the join grant (absent from older servers). */
  rtc?: unknown;
  /** T029.02: the prejoin decision (set by the client). */
  prejoin?: { audioOnly: boolean; warning: string; startMuted?: boolean };
  /** T032: the sources the grant may publish (absent from older servers). */
  publish?: unknown;
  /** T039: the call's meeting and what the token may publish (parseCallMeeting). */
  meeting?: unknown;
  /** T043: names this grant in an automatic rejoin (absent from older servers). */
  grantId?: string;
  /** T044: the call's pending or running recording (absent from older servers). */
  recording?: CallRecordingView | null;
}
