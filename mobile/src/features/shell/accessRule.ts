// M2-T05.1 (D-SHELL-02): what a refused answer means for the work on this
// phone.
//
// - 401: the session is over. Everything is cleared at once.
// - 403 or 404 on the company itself (bootstrap) or on the session: the access
//   is really gone. Everything is cleared at once.
// - 403 or 404 on anything else: perhaps only this one page is gone. The server
//   is asked once if the company is still open for this person. Ten refused
//   answers at the same time share one question. Everything is cleared only if
//   the company is gone; otherwise drafts and waiting messages stay and only
//   the page says "This is not available any more."
// - No clear answer to the question: nothing is cleared and nothing is
//   remembered, so the next refused answer asks again.
//
// Refusals that say nothing about access (a mistyped password, a wrong code, an
// older server without a route) are left out by the client before this rule.

/** What a page says when the server does not give its record any more (G-SHELL-C08). */
export const notAvailableText = "This is not available any more.";
/**
 * Refused, or not there for this person. The rest of the app keeps its data
 * then, so the page itself must drop what it shows of this record.
 */
export const isRefused = (error: unknown): boolean =>
  [403, 404].includes(Number((error as { status?: unknown } | null)?.status));

export interface Refusal {
  status: number;
  /** error.code of the answer. */
  code?: string;
  /** The path without "/api", for example "/companies/c_1/tasks/t_1". */
  path: string;
  /** What scope() said when the request was sent. */
  scope: string;
}

export type LossReason =
  /** Sign-in opens. */
  | "signedOut"
  /** The person must set an own password first. */
  | "passwordRequired"
  /** The person is not in this company any more. */
  | "companyGone";

/**
 * kept: only this page is refused. lost: everything was cleared. unknown: the
 * question got no answer. stale: the refusal belongs to an earlier account,
 * company or access.
 */
export type RefusalResult = "kept" | "lost" | "unknown" | "stale";

/** The parts of GET /auth/session that the question needs. */
export interface AccessSession {
  passwordChangeRequired?: boolean;
  user: { id: string };
  companies: readonly { id: string }[];
}

export interface AccessRuleDeps {
  /** The person and company that are open now. */
  open(): { userId: string; companyId: string };
  /**
   * Names the present account, company and access. It must change when one of
   * them changes, also when the same person signs in again: the generation of
   * the client belongs in it.
   */
  scope(): string;
  /**
   * Asks GET /auth/session. A refusal must be thrown with its `status` and must
   * not come back to this rule, or the question would ask itself.
   */
  ask(): Promise<AccessSession>;
  /** Clears everything. Called once for each loss, before the promise ends. */
  lost(reason: LossReason): void;
  now?(): number;
}

/** Refusals that arrive just after the answer belong to the same question. */
export const SAME_QUESTION_MS = 2000;

const PASSWORD_REQUIRED = "password_change_required";

/** The loss that the refusal itself proves; null: the server must be asked. */
export function provenLoss({ status, code, path }: Pick<Refusal, "status" | "code" | "path">): LossReason | null {
  if (status === 401) return "signedOut";
  if (status === 403 && code === PASSWORD_REQUIRED) return "passwordRequired";
  const address = path.split("?", 1)[0];
  if (address === "/auth/session") return "signedOut";
  return /^\/companies\/[^/]+\/bootstrap$/.test(address) ? "companyGone" : null;
}

export class AccessRule {
  private question: { scope: string; answer: Promise<RefusalResult> } | null = null;
  private kept: { scope: string; at: number } | null = null;
  private endedScope: string | null = null;

  constructor(private readonly deps: AccessRuleDeps) {}

  private now() {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  /** Call it for every 401, 403 and 404 that can say something about access. */
  refused(refusal: Refusal): Promise<RefusalResult> {
    const { scope } = refusal;
    // Checked first: clearing usually changes the scope as well.
    if (scope === this.endedScope) return Promise.resolve("lost");
    if (scope !== this.deps.scope()) return Promise.resolve("stale");
    if (![401, 403, 404].includes(refusal.status)) return Promise.resolve("kept");
    const loss = provenLoss(refusal);
    // The bootstrap of another company says nothing about the open one.
    if (loss && (loss !== "companyGone" || this.isOpenCompany(refusal.path))) return Promise.resolve(this.end(scope, loss));
    if (this.question?.scope === scope) return this.question.answer;
    if (this.kept?.scope === scope && Math.abs(this.now() - this.kept.at) < SAME_QUESTION_MS) return Promise.resolve("kept");
    const question = { scope, answer: this.ask(scope) };
    this.question = question;
    void question.answer.finally(() => {
      if (this.question === question) this.question = null;
    });
    return question.answer;
  }

  private isOpenCompany(path: string) {
    return path.split("/")[2] === encodeURIComponent(this.deps.open().companyId);
  }

  private end(scope: string, reason: LossReason): RefusalResult {
    // A 401 can arrive while the question is running: clear only once.
    if (scope === this.endedScope) return "lost";
    this.endedScope = scope;
    this.kept = null;
    this.deps.lost(reason);
    return "lost";
  }

  private async ask(scope: string): Promise<RefusalResult> {
    const { userId, companyId } = this.deps.open();
    let session: AccessSession;
    try {
      session = await this.deps.ask();
    } catch (error) {
      if (scope === this.endedScope) return "lost";
      if (scope !== this.deps.scope()) return "stale";
      const { status, code } = (error ?? {}) as { status?: unknown; code?: unknown };
      if (status !== 401 && status !== 403 && status !== 404) return "unknown";
      return this.end(scope, status === 403 && code === PASSWORD_REQUIRED ? "passwordRequired" : "signedOut");
    }
    if (scope === this.endedScope) return "lost";
    if (scope !== this.deps.scope()) return "stale";
    if (session.user.id !== userId) return this.end(scope, "signedOut");
    if (session.passwordChangeRequired) return this.end(scope, "passwordRequired");
    if (!session.companies.some((company) => company.id === companyId)) return this.end(scope, "companyGone");
    this.kept = { scope, at: this.now() };
    return "kept";
  }
}
