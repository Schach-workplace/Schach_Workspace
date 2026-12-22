import { attentionRoute, type AttentionRoute } from "./attentionRoute";
import type { NotificationTarget } from "../../shared/communication/notifications";

interface Session {
  passwordChangeRequired?: boolean;
  user: { id: string };
  companies: { id: string }[];
}
/**
 * Native push hints are body-free. The backend (backend/platform
 * push_providers.go, PushHint) sends only opaque ids: `eventId`, `companyId`
 * and exactly one of `conversationId` (chat) or `attentionId` (Inbox item).
 * An attention hint is resolved through the authenticated single-item
 * attention API; task and expense items open their detail screens, anything
 * else (or a denied/missing item) opens the company Inbox. A meeting reminder
 * (T036) resolves to its room plus the meeting and occurrence, which open
 * that occurrence with Join.
 */
export type NotificationDestination =
  | { companyId: string; conversationId: string; messageId?: string; meetingId?: string; occurrenceId?: string; panel?: "lobby" }
  | { companyId: string; taskId: string }
  | { companyId: string; expenseId: string }
  | { companyId: string; route: AttentionRoute }
  | { companyId?: string; inbox: true };
/** The fields of GET /companies/{c}/attention/{id} `item` used for routing. */
export interface AttentionTarget {
  id?: string;
  companyId?: string;
  sourceKind?: string;
  sourceId?: string;
  link?: string;
}
const valid = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 100;
export class AuthorizedNotificationTarget {
  private seen = new Set<string>();
  private opening = new Set<string>();
  private sequence = 0;
  constructor(
    private session: () => Promise<Session>,
    private authorize: (company: string, id: string) => Promise<unknown>,
    private navigate: (target: NotificationDestination) => void,
    private generation: () => number,
    private attention?: (
      company: string,
      id: string,
    ) => Promise<AttentionTarget>,
    /**
     * T026.03: resolves the notification event itself for this session
     * (GET .../notifications/{event}/target). Null means it no longer opens
     * (removed, offboarded, history hidden), and nothing is shown.
     */
    private resolveEvent?: (
      company: string,
      eventId: string,
    ) => Promise<NotificationTarget | null>,
  ) {}
  /**
   * @param input notification `data` payload (untrusted).
   * @param fallbackId notification request identifier used to deduplicate
   * hints that carry no event id.
   */
  async open(input: unknown, fallbackId?: string) {
    const hint =
      input && typeof input === "object"
        ? (input as Record<string, unknown>)
        : {};
    const dedupe = valid(hint.eventId)
      ? "event:" + hint.eventId
      : valid(fallbackId)
        ? "request:" + fallbackId
        : "";
    if (dedupe && (this.seen.has(dedupe) || this.opening.has(dedupe))) return;
    if (dedupe) this.opening.add(dedupe);
    const sequence = ++this.sequence,
      current = this.generation();
    const fresh = () =>
      sequence === this.sequence && current === this.generation();
    const show = (target: NotificationDestination) => {
      if (!fresh()) return;
      this.navigate(target);
      if (dedupe) {
        this.seen.add(dedupe);
        if (this.seen.size > 256) {
          const oldest = this.seen.values().next().value;
          if (oldest) this.seen.delete(oldest);
        }
      }
    };
    try {
      if (!valid(hint.eventId) || !valid(hint.companyId)) {
        show({ inbox: true });
        return;
      }
      const companyId = hint.companyId;
      const session = await this.session();
      if (!fresh() || session.passwordChangeRequired) return;
      if (!session.companies.some((c) => c.id === companyId))
        throw Error("Notification company unavailable.");
      if (valid(hint.conversationId) && this.resolveEvent) {
        const target = await this.resolveEvent(companyId, hint.eventId);
        if (
          !target ||
          target.companyId !== companyId ||
          target.conversationId !== hint.conversationId
        )
          throw Error("This notification is no longer available.");
        const messageId = target.threadRootId ?? target.messageId;
        show({
          companyId,
          conversationId: target.conversationId,
          ...(messageId ? { messageId } : {}),
          ...(target.meetingId && target.occurrenceId
            ? { meetingId: target.meetingId, occurrenceId: target.occurrenceId, ...(target.kind === "meeting_lobby" ? { panel: "lobby" as const } : {}) }
            : {}),
        });
      } else if (valid(hint.conversationId)) {
        await this.authorize(companyId, hint.conversationId);
        show({ companyId, conversationId: hint.conversationId });
      } else if (valid(hint.attentionId) && this.attention) {
        show(await this.attentionDestination(companyId, hint.attentionId));
      } else {
        show({ companyId, inbox: true });
      }
    } catch (error) {
      if (fresh()) throw error;
    } finally {
      if (dedupe) this.opening.delete(dedupe);
    }
  }
  /** Missing items open Inbox. Temporary failures leave the hint retryable. */
  private async attentionDestination(
    companyId: string,
    attentionId: string,
  ): Promise<NotificationDestination> {
    const inbox = { companyId, inbox: true as const };
    let item: AttentionTarget;
    try {
      item = (await this.attention!(companyId, attentionId)) ?? {};
    } catch (error) {
      const status = (error as { status?: number } | undefined)?.status;
      if (status === 0 || status === 429 || (status !== undefined && status >= 500))
        throw error;
      return inbox;
    }
    if (item.companyId !== companyId || !valid(item.sourceId)) return inbox;
    if (item.sourceKind === "task") return { companyId, taskId: item.sourceId };
    if (item.sourceKind === "expense")
      return { companyId, expenseId: item.sourceId };
    const route = attentionRoute(companyId, item.sourceKind ?? "", item.sourceId, item.link);
    if (route) return { companyId, route };
    return inbox;
  }
}
