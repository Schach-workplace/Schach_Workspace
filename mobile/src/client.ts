import { isIntelligenceRawExpiry } from "../../shared/intelligence/rawExpiry";
import { capabilitiesPath } from "../../shared/communication/messageCapabilities";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { authorizedSource } from "../../shared/communication/history";
import { nativeClientHeaders } from "./clientInfo";
import { configuredServer, expoGoServerPinned, isStagingBuild } from "./serverConfig";
import { AccessRule, provenLoss, type LossReason, type RefusalResult } from "./features/shell/accessRule";
import { readLimit } from "./features/shell/connection";
import { multipartFile } from "./multipart";
import { isNewInstall, markInstalled } from "./newInstall";
import { resetConnectScope } from "../../shared/communication/scopeStores";

/**
 * T031: on iOS the session is stored readable after the first unlock (this
 * device only, never in backups), so a call answered from the lock screen
 * through CallKit can still reach the server while the phone stays locked.
 */
function vaultOptions(): SecureStore.SecureStoreOptions | undefined {
  try {
    return Platform.OS === "ios" ? { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY } : undefined;
  } catch {
    return undefined;
  }
}
function vaultSet(name: string, value: string) {
  const options = vaultOptions();
  return options ? SecureStore.setItemAsync(name, value, options) : SecureStore.setItemAsync(name, value);
}

/** How long sign-out waits for the server before signing out locally. */
export const logoutWaitMs = 5000;
/** After a new install nobody waits for the end of the earlier session. */
export const earlierSessionWaitMs = 60_000;
export const companyNetworkMessage =
  "Could not reach Workspace. Check Wi-Fi or mobile data, then try again.";
export interface Session {
  user: { id: string; name: string; email?: string; isPlatformAdmin?: boolean };
  passwordChangeRequired?: boolean;
  /** The terms of use that the server has now. A server from before says nothing about them. */
  termsVersion?: string;
  termsAccepted?: boolean;
  companies: { id: string; name: string; slug?: string; industry?: string }[];
}
/** M2-T04.2: what one request says about the connection. */
export interface ServerContact {
  /** 0: no answer came. */
  status: number;
  /** From sending until the whole answer was here. */
  ms: number;
  /** Count it as fast or slow. Files and changes say nothing about that. */
  read: boolean;
}
/** How long one native call request may take before its outcome counts as unknown. */
export const CALL_REQUEST_TIMEOUT_MS = 15_000;

const CALL_SEGMENT = "[^/?#]+";
const CALL_ROUTES: readonly [string, RegExp][] = [
  ["GET", new RegExp(`^/companies/${CALL_SEGMENT}/calls/incoming$`)],
  ["GET", new RegExp(`^/companies/${CALL_SEGMENT}/calls/${CALL_SEGMENT}$`)],
  // T042: where the person is in a meeting's call (404: no meeting's call).
  ["GET", new RegExp(`^/companies/${CALL_SEGMENT}/calls/${CALL_SEGMENT}/breakouts$`)],
  ["POST", new RegExp(`^/companies/${CALL_SEGMENT}/calls/${CALL_SEGMENT}/(answer|decline|participant|token|renew|handoff)$`)],
  // M8-T16: asked by a tap of the person in the call
  ["POST", new RegExp(`^/companies/${CALL_SEGMENT}/calls/${CALL_SEGMENT}/(kind|present|ask-unmute)$`)],
];

/** T030: the (method, path) pairs requestCall accepts; no dot segments. */
export function callRoute(method: string, path: string) {
  if (path.split("/").some((segment) => /^(\.|%2e){1,2}$/i.test(segment))) return false;
  return CALL_ROUTES.some(([m, route]) => m === method && route.test(path));
}

export class NativeApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    // Per-row validation details (e.g. atomic task import), when sent.
    public rows: { row: number; message: string }[] = [],
    /** Additive detail, e.g. why a replay position needs a snapshot (T016). */
    public reason = "",
  ) {
    super(message);
    this.name = "NativeApiError";
  }
}
const key = "schach.session";
const endpointKey = "schach.endpoint";
/**
 * T031: the only paths iOS CallKit requests may use. The call segment must be
 * a call id ("call_…"), never a route literal such as "incoming".
 */
const callKitPath =
  /^\/(devices\/[A-Za-z0-9_-]{1,100}\/voip|companies\/[A-Za-z0-9_-]{1,100}\/calls\/call_[A-Za-z0-9_-]{1,95}(\/(answer|decline|token|participant))?)$/;
export const callKitRequestMs = 20000;
// The server streams a header, one redaction notice and X-Export-Rows
// records. Count only unquoted line endings (Go encoding/csv uses LF).
function completeAuditCsv(bytes: Uint8Array, rows: number) {
  const header = "time,actor,action,subject,detail\n";
  if (!header.split("").every((c, i) => bytes[i] === c.charCodeAt(0)) || bytes.at(-1) !== 10) return false;
  let quoted = false;
  let records = 0;
  let columns = 1;
  for (let i = header.length; i < bytes.length; i++) {
    if (bytes[i] === 34) quoted = !quoted;
    if (quoted) continue;
    if (bytes[i] === 44) columns++;
    if (bytes[i] !== 10) continue;
    if (columns !== 5) return false;
    if (records === 0) {
      const notice = String.fromCharCode(...bytes.subarray(header.length, Math.min(i, header.length + 128)));
      if (!/^[^,]+,system,export_notice,audit_export,/.test(notice)) return false;
    }
    records++;
    columns = 1;
  }
  return !quoted && records === rows + 1;
}

export class NativeClient {
  endpoint = "";
  token = "";
  userId = "";
  generation = 0;
  /** The access is really lost and everything was cleared: 401 the session, 403 the company. */
  onPolicyChange: ((status: number, passwordRequired?: boolean) => void) | undefined;
  /** M2-T04.2: every answer and every missing one, never a cancelled request. */
  onContact: ((contact: ServerContact) => void) | undefined;
  /** The company that is open now, for the question after a refused answer. */
  openCompany: () => string = () => "";
  // The generation changes with every sign-in, sign-out, company and access.
  private access = new AccessRule({
    open: () => ({ userId: this.userId, companyId: this.openCompany() }),
    scope: () => String(this.generation),
    ask: () => this.send<Session>("/auth/session", "GET", undefined, false, undefined, undefined, true),
    lost: (reason) => this.lose(reason),
  });
  private requests = new Set<AbortController>();
  private callKitRequests = new Set<AbortController>();
  private privateCancellations = new Set<() => void>();
  registerCancellation(cancel: () => void) {
    this.privateCancellations.add(cancel);
    return () => {
      this.privateCancellations.delete(cancel);
    };
  }
  private vault: Promise<void> = Promise.resolve();
  private address(endpoint: string) {
    const u = new URL(endpoint);
    if (
      u.protocol !== "https:" &&
      !(typeof __DEV__ !== "undefined" && __DEV__ && u.protocol === "http:") &&
      // The test build of scripts/mobile-e2e: release code with a test server on this phone's own address (adb reverse)
      !(process.env.EXPO_PUBLIC_QA_BUILD === "1" && u.protocol === "http:" && u.hostname === "127.0.0.1")
    )
      throw new Error("A secure company server is required.");
    if (u.username || u.password || u.search || u.hash || u.pathname !== "/")
      throw new Error(
        "Use the company server origin without credentials or a path.",
      );
    return u.origin;
  }
  private configuredOrigin() {
    return isStagingBuild() || expoGoServerPinned() ? this.address(configuredServer()) : "";
  }
  private requestAddress(endpoint: string) {
    const origin = this.address(endpoint);
    const configured = this.configuredOrigin();
    if (configured && configured !== origin)
      throw new Error(
        isStagingBuild() ? "Use the configured staging server." : "Open Expo Go with the Workspace server you want to use.",
      );
    return origin;
  }
  private persist(generation: number, token: string, endpoint: string) {
    this.vault = this.vault
      .catch(() => {})
      .then(async () => {
        if (generation !== this.generation) return;
        await vaultSet(key, token);
        await vaultSet(endpointKey, endpoint);
      });
    return this.vault;
  }
  async restore() {
    const current = this.generation;
    await this.vault.catch(() => {});
    const [endpoint, token] = await Promise.all([
      SecureStore.getItemAsync(endpointKey),
      SecureStore.getItemAsync(key),
    ]);
    const before = await isNewInstall();
    if (current !== this.generation) return;
    try {
      const configured = this.configuredOrigin();
      const stored = endpoint ? this.address(endpoint) : "";
      this.endpoint = configured || stored;
      this.token = stored && stored === this.endpoint ? (token ?? "") : "";
      if (before) await this.endEarlierInstall();
      if (!this.token) this.userId = "";
      // T031: a session stored by an older build moves to the lock-screen
      // readable class on the first unlocked start.
      else if (vaultOptions() && endpoint) void this.persist(current, this.token, endpoint).catch(() => {});
    } catch {
      this.token = "";
      this.endpoint = "";
      await SecureStore.deleteItemAsync(key);
    }
    await markInstalled();
  }
  /** The app was deleted and installed again: like a sign-out, because another person may hold the phone now. */
  private async endEarlierInstall() {
    const { token, endpoint } = this;
    this.forgetToken();
    if (token) void this.revokeSession(endpoint, token, earlierSessionWaitMs);
    resetConnectScope("logout");
    await this.vault;
  }
  async login(
    endpoint: string,
    email: string,
    password: string,
    code = "",
    recoveryCode = "",
  ) {
    const origin = this.requestAddress(endpoint);
    this.clearGeneration();
    const current = this.generation;
    this.token = "";
    this.endpoint = origin;
    const result = await this.request<{ session: Session; token: string }>(
      "/auth/mobile-login",
      "POST",
      { email, password, code, recoveryCode },
    );
    if (current !== this.generation)
      throw new Error("Account changed during sign in.");
    this.token = result.token;
    this.userId = result.session.user.id;
    await this.persist(current, result.token, this.endpoint);
    if (current !== this.generation)
      throw new Error("Account changed during sign in.");
    return result.session;
  }
  clearGeneration() {
    this.generation++;
    for (const cancel of this.privateCancellations) cancel();
    for (const request of this.requests) request.abort();
    this.requests.clear();
  }
  private lose(reason: LossReason) {
    if (reason === "signedOut") this.forgetToken();
    this.clearGeneration();
    if (reason === "passwordRequired") this.onPolicyChange?.(403, true);
    else this.onPolicyChange?.(reason === "signedOut" ? 401 : 403);
  }
  /**
   * M2-T05 (D-SHELL-02): one refused page does not clear the work. Only a loss
   * that is proven, or that the server confirms, clears everything. A result
   * that belongs to an earlier account or company throws.
   */
  private async refused(status: number, code: string, path: string, generation: number): Promise<RefusalResult> {
    const refusal = { status, code, path, scope: String(generation) };
    const loss = provenLoss(refusal);
    // No company is open (sign-in, invitations): there is no company to lose.
    if ((!loss || loss === "companyGone") && !this.openCompany()) return "kept";
    const result = await this.access.refused(refusal);
    if (result === "stale" || (result !== "lost" && generation !== this.generation))
      throw new Error("Account or company changed. Refresh current access.");
    return result;
  }
  async logout() {
    const { token, endpoint } = this;
    this.forgetToken();
    this.clearGeneration();
    const cleared = this.vault;
    // Revocation addresses the old session only, even if the person signs in again.
    const confirmed = token ? this.revokeSession(endpoint, token) : Promise.resolve(true);
    await cleared;
    return { confirmed: await confirmed };
  }
  private async revokeSession(endpoint: string, token: string, waitMs = logoutWaitMs) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = fetch(endpoint + "/api/auth/logout", {
        method: "POST",
        headers: { Accept: "application/json", Authorization: "Bearer " + token },
        credentials: "omit",
        signal: controller.signal,
      }).then((reply) => reply.ok, () => false);
      const deadline = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(false);
        }, waitMs);
      });
      return await Promise.race([response, deadline]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  /** The server ended this session (revoked, expired or signed out
   * elsewhere): drop the stored token so it is not restored on next launch. */
  forgetToken() {
    for (const request of this.callKitRequests) request.abort();
    this.callKitRequests.clear();
    this.token = "";
    this.userId = "";
    this.vault = this.vault
      .catch(() => {})
      .then(() => SecureStore.deleteItemAsync(key));
  }
  async request<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
    // The external guest list intentionally answers 404 when guest sharing
    // is off. Keep the rest of the conversation open in that case. An older
    // server has no minutes of a meeting and answers 404 too.
    const optional = method === "GET" &&
      /^\/companies\/[^/?]+\/(conversations\/[^/?]+\/external-guests|calls\/[^/?]+\/minutes(\?occurrence=[^&#]+)?)$/.test(path);
    return this.send<T>(path, method, body, optional, signal);
  }
  /**
   * T017 receipts are best effort: a 404 (an older server without the
   * endpoint, a retired device, a room left meanwhile) is answered in place
   * and is not treated as a change of company access.
   */
  async requestReceipt<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    if (
      !/^\/companies\/[^/]+\/(connect\/v2\/receipts(\/preference)?|conversations\/[^/]+\/receipts)$/.test(
        path,
      )
    )
      throw Error("Choose a receipt path.");
    return this.send<T>(path, method, body, true);
  }
  /**
   * T021 capability negotiation: an older server answers 404, which means
   * "no rich formats" and is not treated as a change of company access.
   */
  async requestCapabilities<T>(company: string): Promise<T> {
    return this.send<T>(capabilitiesPath(company), "GET", undefined, true);
  }
  /**
   * T023 search: an older server has no v2 search route and answers 404
   * without an error code, which the caller treats as "use the legacy
   * search"; it is answered in place and not treated as a change of company
   * access. Any other answer is thrown as usual.
   */
  async requestSearch<T>(path: string): Promise<T> {
    if (!/^\/companies\/[^/?]+\/connect\/v2\/search\/(messages|rooms|people)(\?|$)/.test(path))
      throw Error("Choose a search path.");
    return this.send<T>(path, "GET", undefined, true);
  }
  /**
   * T030 native call requests: GET the incoming list or one call's state, and
   * POST answer, decline, participant (the release of a reservation whose join
   * failed), token (the join), renew or handoff (T033). Only these (method, path) pairs pass; a "."
   * or ".." segment (also percent-encoded) never does. A 403 or 404 here means
   * "this call is gone for you", never a change of company access, so the
   * global scope reset does not run. They run in their own abort scope:
   * clearGeneration (the app going to the background, a company switch) does
   * not cancel one in flight; the caller's signal, the timeout
   * (CALL_REQUEST_TIMEOUT_MS) or a change of account does. A 401 still ends
   * the session as everywhere else.
   */
  async requestCall<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
    if (!callRoute(method, path)) throw Error("Choose a call path.");
    const { endpoint, token } = this;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CALL_REQUEST_TIMEOUT_MS);
    const forward = () => controller.abort();
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener("abort", forward);
    try {
      let response: Response;
      try {
        response = await fetch(endpoint + "/api" + path, {
          method,
          signal: controller.signal,
          headers: {
            Accept: "application/json",
            ...(token ? { Authorization: "Bearer " + token } : {}),
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        // A timeout or a lost connection: the outcome is unknown to the caller.
        throw new NativeApiError(0, timedOut ? "timeout" : "network", companyNetworkMessage);
      }
      const value = await response.json().catch(() => ({}));
      if (endpoint !== this.endpoint || token !== this.token)
        throw new Error("The account changed during the call request.");
      if (!response.ok) {
        if (response.status === 401) {
          this.forgetToken();
          this.clearGeneration();
          this.onPolicyChange?.(401);
        }
        throw new NativeApiError(
          response.status,
          value.error?.code ?? "",
          value.error?.message ?? "The call is no longer available.",
        );
      }
      return value as T;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", forward);
    }
  }
  /**
   * T031: requests for iOS CallKit (VoIP registration, the call a push names,
   * answer, decline, join token, releasing a reservation). They differ from
   * ordinary requests in two ways:
   * - 403 and 404 are answered in place and never reset the app's scope: an
   *   older server without the VoIP route, a device not bound to this session
   *   or a call in another company than the selected one says nothing about
   *   the selected company's access. A 401 still ends the session.
   * - CallKit's own screens move the app out of "active", which aborts every
   *   ordinary request (clearGeneration). These run in their own abort scope,
   *   ended only by sign-out or an account change, and time out on their own.
   * A request that was cancelled, timed out or lost the network rejects with
   * status 0: its effect on the server is unknown.
   */
  async requestCallKit<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    if (!callKitPath.test(path)) throw Error("Choose a CallKit path.");
    const { token, endpoint } = this;
    if (!token) throw new NativeApiError(401, "unauthenticated", "Sign in to Workspace to answer calls.");
    const abort = new AbortController();
    this.callKitRequests.add(abort);
    const timer = setTimeout(() => abort.abort(), callKitRequestMs);
    try {
      let response: Response;
      try {
        response = await fetch(endpoint + "/api" + path, {
          method,
          signal: abort.signal,
          headers: {
            Accept: "application/json",
            Authorization: "Bearer " + token,
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch {
        if (abort.signal.aborted) throw new NativeApiError(0, "cancelled", "The request was cancelled.");
        throw new NativeApiError(0, "network", companyNetworkMessage);
      }
      const value = await response.json().catch(() => ({}));
      if (token !== this.token || endpoint !== this.endpoint)
        throw new NativeApiError(0, "account_changed", "The account changed during call setup.");
      if (abort.signal.aborted) throw new NativeApiError(0, "cancelled", "The request was cancelled.");
      if (!response.ok) {
        if (response.status === 401) {
          this.forgetToken();
          this.clearGeneration();
          this.onPolicyChange?.(401);
        }
        throw new NativeApiError(
          response.status,
          value.error?.code ?? "",
          value.error?.message ?? "The call is not available.",
        );
      }
      return value as T;
    } finally {
      clearTimeout(timer);
      this.callKitRequests.delete(abort);
    }
  }
  /**
   * T046 meeting recaps: an older server has no recap routes and answers 404,
   * as does a call whose transcript this person cannot read. Both are shown in
   * place and are not treated as a change of company access.
   */
  async requestRecap<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    if (!/^\/companies\/[^/?]+\/calls\/[^/?]+\/(recaps|recap-sources)(\/|\?|$)/.test(path))
      throw Error("Choose a meeting recap path.");
    return this.send<T>(path, method, body, true);
  }
  async requestAuditCsv(company: string, id: string) {
    if (![company, id].every(value => value && value !== "." && value !== ".."))
      throw Error("Choose a company and audit export.");
    const path = "/companies/" + encodeURIComponent(company) + "/connect/v2/policy/audit-exports/" + encodeURIComponent(id) + "/download";
    return this.send<Uint8Array>(path, "POST", {}, false, undefined, async response => {
      const type = response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
      const size = response.headers.get("Content-Length");
      const limit = 16 * 1024 * 1024;
      if (type !== "text/csv" || !/^\d+$/.test(response.headers.get("X-Export-Rows") ?? "") ||
        (size !== null && (!Number.isSafeInteger(Number(size)) || Number(size) < 1 || Number(size) > limit)))
        throw Error("The server returned an invalid or oversized audit file.");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > limit || (size !== null && bytes.length !== Number(size)) ||
        !completeAuditCsv(bytes, Number(response.headers.get("X-Export-Rows"))))
        throw Error("The audit download was incomplete or invalid.");
      return bytes;
    });
  }
  async requestStatementCsv(company: string, importId: string) {
    const path = `/companies/${encodeURIComponent(company)}/finance/statement-imports/${encodeURIComponent(importId)}/export`;
    return this.send<Uint8Array>(path, "GET", undefined, false, undefined, async (response) => {
      const type = response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
      const size = Number(response.headers.get("Content-Length"));
      if (type !== "text/csv" || !Number.isInteger(size) || size < 1 || size > 16 * 1024 * 1024)
        throw Error("The server returned an invalid or oversized statement file.");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length !== size) throw Error("The statement download was incomplete.");
      return bytes;
    });
  }
  /** T036: one meeting's calendar file (text/calendar, at most 1 MiB). */
  async requestMeetingIcs(company: string, meeting: string) {
    const path = `/companies/${encodeURIComponent(company)}/meetings/${encodeURIComponent(meeting)}/ics`;
    return this.send<string>(path, "GET", undefined, false, undefined, async (response) => {
      const type = response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
      if (type !== "text/calendar") throw Error("The server returned an invalid calendar file.");
      const text = await response.text();
      if (!text.startsWith("BEGIN:VCALENDAR") || text.length > 1024 * 1024)
        throw Error("The server returned an invalid calendar file.");
      return text;
    });
  }
  async requestReportQuestion<T>(
    companyId: string,
    endpoint:
      | "/reports/questions"
      | "/reports/questions/capabilities"
      | "/reports/questions/route"
      | "/chat"
      | `/projects/${string}/chat`,
    method = "GET",
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.send<T>(
      `/companies/${encodeURIComponent(companyId)}${endpoint}`,
      method,
      body,
      true,
      signal,
    );
  }
  /** Signed-out request (password reset). Never sends or changes the session. */
  async publicRequest<T>(
    endpoint: string,
    path:
      | "/auth/password-reset"
      | "/auth/password-reset/request"
      | "/auth/password-reset/confirm"
      | "/invitations/preview"
      | "/invitations/join",
    method = "GET",
    body?: unknown,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    let response: Response;
    try {
      response = await fetch(this.requestAddress(endpoint) + "/api" + path, {
        method,
        headers: {
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        credentials: "omit",
        redirect: "error",
      });
    } catch {
      throw new NativeApiError(
        0,
        "network",
        "Cannot reach the company server. Check the connection and try again.",
      );
    } finally {
      clearTimeout(timer);
    }
    const data = (await response.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string };
    } & T;
    if (!response.ok)
      throw new NativeApiError(
        response.status,
        data.error?.code ?? "request_failed",
        data.error?.message || "Request failed (" + response.status + ").",
      );
    return data;
  }
  async requestThread<T>(path: string): Promise<T> {
    if (
      !/^\/companies\/[^/]+\/conversations\/[^/]+\/messages\/[^/]+\/thread(\?cursor=[^&/?]+)?$/.test(
        path,
      )
    )
      throw Error("Choose a conversation message source.");
    return authorizedSource<T>(
      (p) => this.send<T>(p, "GET", undefined, p === path),
      path,
      path.split("/messages/")[0],
    );
  }
  /**
   * T048 files, boards and board exports of a room: one exchange answered as
   * { status, body } and never thrown (status 0 when the server cannot be
   * reached or the account changed meanwhile), as the shared BoardTransport
   * expects. A 403 or 404 here concerns this room's files or boards (no right
   * to post, an older server without the routes, a linked source room the
   * reader cannot read) and is answered in place, not treated as a change of
   * company access; a 401 still ends the session.
   */
  async requestKnowledge(
    companyId: string,
    method: "GET" | "POST" | "DELETE",
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: any }> {
    if (!/^\/conversations\/[^/?]+\/(files|boards)(\/|\?|$)/.test(path))
      return { status: 400, body: { error: { code: "invalid_path", message: "Choose a files or boards path." } } };
    const current = this.generation;
    const abort = new AbortController();
    const limit = readLimit(method);
    const timer = limit === null ? undefined : setTimeout(() => abort.abort(), limit);
    this.requests.add(abort);
    try {
      let response: Response;
      try {
        response = await fetch(this.endpoint + "/api/companies/" + encodeURIComponent(companyId) + path, {
          method,
          signal: abort.signal,
          headers: {
            Accept: "application/json",
            ...(this.token ? { Authorization: "Bearer " + this.token } : {}),
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch {
        return { status: 0, body: null };
      }
      const value: unknown = await response.json().catch(() => null);
      if (current !== this.generation || abort.signal.aborted) return { status: 0, body: null };
      if (response.status === 401) {
        this.forgetToken();
        this.clearGeneration();
        this.onPolicyChange?.(401);
      }
      return { status: response.status, body: value };
    } finally {
      clearTimeout(timer);
      this.requests.delete(abort);
    }
  }
  private async send<T>(
    path: string,
    method: string,
    body?: unknown,
    contextual = false,
    signal?: AbortSignal,
    readCsv?: (response: Response) => Promise<T>,
    // The question of the access rule: its own refusal must not ask again.
    question = false,
  ): Promise<T> {
    const current = this.generation;
    const abort = new AbortController();
    const cancel = () => abort.abort();
    if (signal?.aborted) cancel();
    signal?.addEventListener("abort", cancel, { once: true });
    this.requests.add(abort);
    const started = Date.now();
    const contact = (status: number) =>
      this.onContact?.({ status, ms: Date.now() - started, read: method === "GET" && !readCsv });
    let timedOut = false;
    const limit = readLimit(method);
    const timer = limit === null ? undefined : setTimeout(() => {
      if (abort.signal.aborted) return;
      timedOut = true;
      cancel();
    }, limit);
    const noAnswer = () => {
      contact(0);
      return new NativeApiError(0, "network", companyNetworkMessage);
    };
    try {
      let response: Response;
      try {
        response = await fetch(this.endpoint + "/api" + path, {
          method,
          signal: abort.signal,
          headers: {
            Accept: readCsv ? "text/csv" : "application/json",
            ...nativeClientHeaders(),
            ...(this.token ? { Authorization: "Bearer " + this.token } : {}),
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (error) {
        if (abort.signal.aborted && !timedOut) throw error;
        throw noAnswer();
      }
      // The limit is for an answer. A large file may take longer to arrive.
      if (readCsv) clearTimeout(timer);
      const value = response.ok && readCsv
        ? await readCsv(response)
        : await response.json().catch(() => ({}));
      clearTimeout(timer);
      if (current !== this.generation)
        throw new Error("Account or company changed. Refresh current access.");
      if (timedOut) throw noAnswer();
      if (abort.signal.aborted) throw Error("Request was cancelled.");
      contact(response.status);
      if (!response.ok) {
        let fallback = "Company access is unavailable.";
        if (
          !question &&
          [401, 403, 404].includes(response.status) &&
          !isIntelligenceRawExpiry(
            path,
            method,
            response.status,
            value.error?.code ?? "",
          ) &&
          !(contextual && response.status === 404) &&
          // A mistyped password is not a change of access.
          value.error?.code !== "invalid_password" &&
          !(response.status === 403 && value.error?.code === "email_change_disabled" &&
            ["/auth/email/request", "/auth/email/confirm"].includes(path)) &&
          // Authenticator verification can reject a code while the session is valid.
          !(response.status === 401 && value.error?.code === "invalid_mfa" &&
            ["/auth/mfa/confirm", "/auth/mfa/disable"].includes(path))
        ) {
          const result = await this.refused(response.status, value.error?.code ?? "", path, current);
          if (result !== "lost") {
            if (abort.signal.aborted) throw Error("Request was cancelled.");
            fallback = "This is not available any more.";
          }
        }
        throw new NativeApiError(
          response.status,
          value.error?.code ?? "",
          value.error?.message ?? fallback,
          Array.isArray(value.error?.rows) ? value.error.rows : [],
          typeof value.error?.reason === "string" ? value.error.reason : "",
        );
      }
      return value as T;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      this.requests.delete(abort);
    }
  }
  async appendFile(path: string, file: Blob, name: string, method: "POST" | "PUT" = "POST") {
    const current = this.generation;
    const { endpoint, token } = this;
    const abort = new AbortController();
    this.requests.add(abort);
    try {
      const { fetch: send } = await import("expo/fetch");
      // The file can hold anything, so the line between the parts is random
      const boundary = "----Workspace" + Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 10)).join("");
      const { body, contentType } = await multipartFile(file, name, boundary);
      if (abort.signal.aborted || endpoint !== this.endpoint || token !== this.token)
        throw Error("Company changed during evidence upload.");
      const response = await send(endpoint + "/api" + path, {
        method,
        signal: abort.signal,
        headers: {
          Accept: "application/json",
          Authorization: "Bearer " + token,
          "Content-Type": contentType,
        },
        body,
      });
      const value = (await response.json().catch(() => ({}))) as {
        error?: { code?: string; message?: string };
      };
      if (current !== this.generation)
        throw Error("Company changed during evidence upload.");
      if (!response.ok) {
        if ([401, 403, 404].includes(response.status))
          await this.refused(response.status, value.error?.code ?? "", path, current);
        throw new NativeApiError(
          response.status,
          value.error?.code ?? "",
          value.error?.message ?? "Evidence upload failed.",
        );
      }
      return value;
    } finally {
      this.requests.delete(abort);
    }
  }
  async stageFinanceFile(company: string, id: string, file: Blob) {
    const current = this.generation;
    const { endpoint, token } = this;
    const abort = new AbortController();
    this.requests.add(abort);
    const path = `/companies/${encodeURIComponent(company)}/finance/intakes/${encodeURIComponent(id)}/upload`;
    try {
      const { fetch: send } = await import("expo/fetch");
      if (abort.signal.aborted || endpoint !== this.endpoint || token !== this.token)
        throw Error("Company changed during file staging.");
      const response = await send(
        endpoint + "/api" + path,
        {
          method: "POST",
          signal: abort.signal,
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/octet-stream",
          },
          body: file,
        },
      );
      const value = (await response.json().catch(() => ({}))) as {
        error?: { message?: string; code?: string };
      };
      if (current !== this.generation)
        throw Error("Company changed during file staging.");
      if (!response.ok) {
        if ([401, 403, 404].includes(response.status))
          await this.refused(response.status, value.error?.code ?? "", path, current);
        throw new NativeApiError(
          response.status,
          value.error?.code ?? "",
          value.error?.message ?? "Unable to stage the same reserved file.",
        );
      }
      return value;
    } finally {
      this.requests.delete(abort);
    }
  }
  async upload(company: string, conversation: string, id: string, file: Blob, signal?: AbortSignal) {
    const current = this.generation;
    const { endpoint, token } = this;
    const abort = new AbortController();
    if (signal?.aborted) abort.abort();
    signal?.addEventListener("abort", () => abort.abort(), { once: true });
    this.requests.add(abort);
    try {
      const { fetch: uploadFetch } = await import("expo/fetch");
      if (abort.signal.aborted || endpoint !== this.endpoint || token !== this.token)
        throw Error("Company changed during upload.");
      const response = await uploadFetch(
        endpoint +
          `/api/companies/${encodeURIComponent(company)}/conversations/${encodeURIComponent(conversation)}/media/${encodeURIComponent(id)}/upload`,
        {
          method: "POST",
          signal: abort.signal,
          headers: { Authorization: "Bearer " + token },
          body: file,
        },
      );
      if (current !== this.generation)
        throw new Error("Company changed during upload.");
      if (!response.ok)
        throw new NativeApiError(response.status, "", "Media upload failed. Keep the original and retry.");
    } finally {
      this.requests.delete(abort);
    }
  }
  /**
   * T047.03: sends one part of a resumable upload with its SHA-256. The
   * request is cancelled with the signal and by a sign-out or company switch
   * (like every request of this client).
   */
  async putMediaPart(company: string, path: string, bytes: Uint8Array, sha256: string, signal: AbortSignal) {
    if (!/^\/conversations\/[^/]+\/media\/[^/]+\/parts\/\d+$/.test(path)) throw Error("Choose a media part.");
    const current = this.generation;
    const { endpoint, token } = this;
    const abort = new AbortController();
    if (signal.aborted) abort.abort();
    signal.addEventListener("abort", () => abort.abort(), { once: true });
    this.requests.add(abort);
    try {
      const { fetch: uploadFetch } = await import("expo/fetch");
      if (abort.signal.aborted || endpoint !== this.endpoint || token !== this.token)
        throw Error("Company changed during upload.");
      let response: Awaited<ReturnType<typeof uploadFetch>>;
      try {
        response = await uploadFetch(endpoint + `/api/companies/${encodeURIComponent(company)}${path}`, {
          method: "PUT",
          signal: abort.signal,
          headers: { Authorization: "Bearer " + token, "X-Part-SHA256": sha256 },
          body: bytes as unknown as BodyInit,
        });
      } catch (error) {
        if (abort.signal.aborted) throw error;
        throw new NativeApiError(0, "network", "Cannot reach the server. The upload resumes when the connection is back.");
      }
      if (current !== this.generation) throw new Error("Company changed during upload.");
      if (!response.ok)
        throw new NativeApiError(response.status, "", "Part of the file was not accepted. Retry the upload.");
    } finally {
      this.requests.delete(abort);
    }
  }
}
export const client = new NativeClient();
