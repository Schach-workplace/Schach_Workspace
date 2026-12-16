import { isIntelligenceRawExpiry } from "../../shared/intelligence/rawExpiry";
import { capabilitiesPath } from "../../shared/communication/messageCapabilities";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { authorizedSource } from "../../shared/communication/history";
import { configuredServer, expoGoServerPinned } from "./serverConfig";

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
export const companyNetworkMessage =
  "Could not reach Workspace. Check Wi-Fi or mobile data, then try again.";
export interface Session {
  user: { id: string; name: string; isPlatformAdmin?: boolean };
  companies: { id: string; name: string }[];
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
export class NativeClient {
  endpoint = "";
  token = "";
  userId = "";
  generation = 0;
  onPolicyChange: ((status: number) => void) | undefined;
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
      !(typeof __DEV__ !== "undefined" && __DEV__ && u.protocol === "http:")
    )
      throw new Error("A secure company server is required.");
    if (u.username || u.password || u.search || u.hash || u.pathname !== "/")
      throw new Error(
        "Use the company server origin without credentials or a path.",
      );
    return u.origin;
  }
  private configuredOrigin() {
    return expoGoServerPinned() ? this.address(configuredServer()) : "";
  }
  private requestAddress(endpoint: string) {
    const origin = this.address(endpoint);
    const configured = this.configuredOrigin();
    if (configured && configured !== origin)
      throw new Error(
        "Open Expo Go with the Workspace server you want to use.",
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
    if (current !== this.generation) return;
    try {
      const configured = this.configuredOrigin();
      const stored = endpoint ? this.address(endpoint) : "";
      this.endpoint = configured || stored;
      this.token = stored && stored === this.endpoint ? (token ?? "") : "";
      if (!this.token) this.userId = "";
      // T031: a session stored by an older build moves to the lock-screen
      // readable class on the first unlocked start.
      else if (vaultOptions() && endpoint) void this.persist(current, this.token, endpoint).catch(() => {});
    } catch {
      this.token = "";
      this.endpoint = "";
      await SecureStore.deleteItemAsync(key);
    }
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
  private async revokeSession(endpoint: string, token: string) {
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
        }, logoutWaitMs);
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
    return this.send<T>(path, method, body, false, signal);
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
  private async send<T>(
    path: string,
    method: string,
    body?: unknown,
    contextual = false,
    signal?: AbortSignal,
    readCsv?: (response: Response) => Promise<T>,
  ): Promise<T> {
    const current = this.generation;
    const abort = new AbortController();
    const cancel = () => abort.abort();
    if (signal?.aborted) cancel();
    signal?.addEventListener("abort", cancel, { once: true });
    this.requests.add(abort);
    try {
      let response: Response;
      try {
        response = await fetch(this.endpoint + "/api" + path, {
          method,
          signal: abort.signal,
          headers: {
            Accept: readCsv ? "text/csv" : "application/json",
            ...(this.token ? { Authorization: "Bearer " + this.token } : {}),
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (error) {
        if (abort.signal.aborted) throw error;
        throw new NativeApiError(0, "network", companyNetworkMessage);
      }
      const value = response.ok && readCsv
        ? await readCsv(response)
        : await response.json().catch(() => ({}));
      if (current !== this.generation)
        throw new Error("Account or company changed. Refresh current access.");
      if (abort.signal.aborted) throw Error("Request was cancelled.");
      if (!response.ok) {
        if (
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
          // Authenticator verification can reject a code while the session is valid.
          !(response.status === 401 && value.error?.code === "invalid_mfa" &&
            ["/auth/mfa/confirm", "/auth/mfa/disable"].includes(path))
        ) {
          if (response.status === 401) this.forgetToken();
          this.clearGeneration();
          this.onPolicyChange?.(response.status);
        }
        throw new NativeApiError(
          response.status,
          value.error?.code ?? "",
          value.error?.message ?? "Company access is unavailable.",
          Array.isArray(value.error?.rows) ? value.error.rows : [],
          typeof value.error?.reason === "string" ? value.error.reason : "",
        );
      }
      return value as T;
    } finally {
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
      if (abort.signal.aborted || endpoint !== this.endpoint || token !== this.token)
        throw Error("Company changed during evidence upload.");
      const form = new FormData();
      form.append("file", file, name);
      const response = await send(endpoint + "/api" + path, {
        method,
        signal: abort.signal,
        headers: {
          Accept: "application/json",
          Authorization: "Bearer " + token,
        },
        body: form,
      });
      const value = (await response.json().catch(() => ({}))) as {
        error?: { code?: string; message?: string };
      };
      if (current !== this.generation)
        throw Error("Company changed during evidence upload.");
      if (!response.ok) {
        if ([401, 403, 404].includes(response.status)) {
          if (response.status === 401) this.forgetToken();
          this.clearGeneration();
          this.onPolicyChange?.(response.status);
        }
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
    try {
      const { fetch: send } = await import("expo/fetch");
      if (abort.signal.aborted || endpoint !== this.endpoint || token !== this.token)
        throw Error("Company changed during file staging.");
      const response = await send(
        endpoint +
          `/api/companies/${encodeURIComponent(company)}/finance/intakes/${encodeURIComponent(id)}/upload`,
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
        if ([401, 403, 404].includes(response.status)) {
          if (response.status === 401) this.forgetToken();
          this.clearGeneration();
          this.onPolicyChange?.(response.status);
        }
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
  async upload(company: string, conversation: string, id: string, file: Blob) {
    const current = this.generation;
    const { endpoint, token } = this;
    const abort = new AbortController();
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
        throw new Error("Media upload failed. Keep the original and retry.");
    } finally {
      this.requests.delete(abort);
    }
  }
}
export const client = new NativeClient();
