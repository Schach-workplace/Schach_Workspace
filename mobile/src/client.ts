import { isIntelligenceRawExpiry } from "../../shared/intelligence/rawExpiry";
import * as SecureStore from "expo-secure-store";
import { authorizedSource } from "../../shared/communication/history";
import { configuredServer, expoGoServerPinned } from "./serverConfig";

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
  ) {
    super(message);
    this.name = "NativeApiError";
  }
}
const key = "schach.session";
const endpointKey = "schach.endpoint";
export class NativeClient {
  endpoint = "";
  token = "";
  userId = "";
  generation = 0;
  onPolicyChange: ((status: number) => void) | undefined;
  private requests = new Set<AbortController>();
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
        await SecureStore.setItemAsync(key, token);
        await SecureStore.setItemAsync(endpointKey, endpoint);
      });
    return this.vault;
  }
  async restore() {
    const current = this.generation;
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
    try {
      // Best effort: offline or slow servers must not keep the person signed in
      // on this device. The local session is cleared either way.
      if (this.token)
        await Promise.race([
          this.request("/auth/logout", "POST", {}),
          new Promise((resolve) => setTimeout(resolve, logoutWaitMs)),
        ]).catch(() => {});
    } finally {
      this.token = "";
      this.userId = "";
      this.clearGeneration();
      this.vault = this.vault
        .catch(() => {})
        .then(() => SecureStore.deleteItemAsync(key));
      await this.vault;
    }
  }
  /** The server ended this session (revoked, expired or signed out
   * elsewhere): drop the stored token so it is not restored on next launch. */
  forgetToken() {
    this.token = "";
    this.vault = this.vault
      .catch(() => {})
      .then(() => SecureStore.deleteItemAsync(key));
  }
  async request<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
    return this.send<T>(path, method, body, false, signal);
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
      | "/auth/password-reset/confirm",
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
      !/^\/companies\/[^/]+\/conversations\/[^/]+\/messages\/[^/]+\/thread$/.test(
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
            Accept: "application/json",
            ...(this.token ? { Authorization: "Bearer " + this.token } : {}),
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (error) {
        if (!contextual || abort.signal.aborted) throw error;
        throw new NativeApiError(0, "network", companyNetworkMessage);
      }
      const value = await response.json().catch(() => ({}));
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
          value.error?.code !== "invalid_password"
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
    const abort = new AbortController();
    this.requests.add(abort);
    try {
      const { fetch: send } = await import("expo/fetch");
      const form = new FormData();
      form.append("file", file, name);
      const response = await send(this.endpoint + "/api" + path, {
        method,
        signal: abort.signal,
        headers: {
          Accept: "application/json",
          Authorization: "Bearer " + this.token,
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
    const abort = new AbortController();
    this.requests.add(abort);
    try {
      const { fetch: send } = await import("expo/fetch");
      const response = await send(
        this.endpoint +
          `/api/companies/${company}/finance/intakes/${id}/upload`,
        {
          method: "POST",
          signal: abort.signal,
          headers: {
            Authorization: "Bearer " + this.token,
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
    const abort = new AbortController();
    this.requests.add(abort);
    try {
      const { fetch: uploadFetch } = await import("expo/fetch");
      const response = await uploadFetch(
        this.endpoint +
          `/api/companies/${company}/conversations/${conversation}/media/${id}/upload`,
        {
          method: "POST",
          signal: abort.signal,
          headers: { Authorization: "Bearer " + this.token },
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
